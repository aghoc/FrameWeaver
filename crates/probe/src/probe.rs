use crate::canvas::Gpu;
use fw_desktop::Desktop;
use std::sync::atomic::{AtomicU32, Ordering};
use windows::Wdk::System::SystemServices::RtlGetVersion;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dxgi::IDXGISwapChain1;
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::ProcessStatus::*;
use windows::Win32::System::SystemInformation::OSVERSIONINFOW;
use windows::Win32::System::Threading::GetCurrentProcess;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, Result, w};

const REBUILD: u32 = WM_APP + 1;
const CHECK_EVERY_MS: u32 = 1000;
const COLORS: [(&str, [f32; 4]); 4] = [
    ("파랑", [0.10, 0.35, 0.80, 1.0]),
    ("초록", [0.10, 0.60, 0.35, 1.0]),
    ("주황", [0.90, 0.45, 0.10, 1.0]),
    ("보라", [0.50, 0.25, 0.75, 1.0]),
];

/// Explorer가 새로 뜰 때 모든 최상위 창에 보내는 메시지의 번호.
static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);

pub fn run() -> Result<()> {
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)? };
    println!("FrameWeaver 시험 프로그램 {}", env!("CARGO_PKG_VERSION"));
    println!("Windows 빌드 {}", windows_build());

    let controller = create_controller()?;
    let gpu = Gpu::new()?;
    let mut scene = None;
    rebuild(&mut scene, &gpu);
    print_memory();
    println!("\nEnter를 누르면 끝납니다.");
    close_on_enter(controller);

    unsafe {
        if SetTimer(Some(controller), 1, CHECK_EVERY_MS, None) == 0 {
            return Err(windows::core::Error::from_thread());
        }
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            match message.message {
                REBUILD => rebuild(&mut scene, &gpu),
                WM_TIMER => check(&mut scene, &gpu),
                _ => {
                    DispatchMessageW(&message);
                }
            }
        }
    }
    Ok(())
}

struct Scene {
    desktop: Desktop,
    windows: Vec<(HWND, IDXGISwapChain1)>,
}

impl Scene {
    fn new(gpu: &Gpu) -> Result<Self> {
        let desktop = Desktop::find()?;
        println!("바탕화면 구조: {:?}", desktop.layout);
        // 중간에 실패해도 이미 만든 창은 `Drop`이 정리한다.
        let mut scene = Self { desktop, windows: Vec::new() };
        for (index, area) in monitors().into_iter().enumerate() {
            let (name, color) = COLORS[index % COLORS.len()];
            let window = desktop.create_window(area)?;
            let chain = gpu.fill(window, color).inspect_err(|_| unsafe {
                let _ = DestroyWindow(window);
            })?;
            scene.windows.push((window, chain));
            println!(
                "모니터 {}: {name}, {}x{}, 위치 ({}, {})",
                index + 1,
                area.right - area.left,
                area.bottom - area.top,
                area.left,
                area.top,
            );
        }
        Ok(scene)
    }

    fn is_alive(&self) -> bool {
        self.desktop.is_alive()
            && self.windows.iter().all(|(window, _)| unsafe { IsWindow(Some(*window)).as_bool() })
    }
}

impl Drop for Scene {
    fn drop(&mut self) {
        for (window, chain) in self.windows.drain(..) {
            drop(chain);
            // Explorer가 종료됐다면 자식인 우리 창도 이미 없다.
            let _ = unsafe { DestroyWindow(window) };
        }
        self.desktop.repaint();
    }
}

fn rebuild(scene: &mut Option<Scene>, gpu: &Gpu) {
    *scene = None;
    match Scene::new(gpu) {
        Ok(new) => *scene = Some(new),
        Err(error) => println!("아직 붙일 수 없음, 1초 뒤 다시 시도: {error}"),
    }
}

fn check(scene: &mut Option<Scene>, gpu: &Gpu) {
    let Some(current) = scene.as_ref().filter(|scene| scene.is_alive()) else {
        println!("배경 창이 없어 다시 만듭니다.");
        return rebuild(scene, gpu);
    };
    for (window, _) in &current.windows {
        match current.desktop.restack(*window) {
            Ok(false) => {}
            Ok(true) => println!("배경 창이 가려져 아이콘 바로 뒤로 되돌렸습니다."),
            Err(error) => println!("창 순서를 바꾸지 못함: {error}"),
        }
    }
}

/// 숨겨진 최상위 창. 메시지 전용 창은 Explorer와 모니터 변경 알림을 받지 못한다.
fn create_controller() -> Result<HWND> {
    unsafe {
        TASKBAR_CREATED.store(RegisterWindowMessageW(w!("TaskbarCreated")), Ordering::Relaxed);
        let instance = GetModuleHandleW(None)?.into();
        let class = w!("FrameWeaverProbe");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(controller_proc),
            hInstance: instance,
            lpszClassName: class,
            ..Default::default()
        });
        CreateWindowExW(
            WS_EX_TOOLWINDOW, class, w!("FrameWeaver"), WS_POPUP, 0, 0, 0, 0, None, None,
            Some(instance), None,
        )
    }
}

unsafe extern "system" fn controller_proc(
    window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM,
) -> LRESULT {
    unsafe {
        match message {
            WM_DESTROY => PostQuitMessage(0),
            // 다른 프로세스가 직접 보낸 메시지는 메시지 루프에 나타나지 않으므로 넘겨준다.
            _ if message == WM_DISPLAYCHANGE
                || message == TASKBAR_CREATED.load(Ordering::Relaxed) =>
            {
                let _ = PostMessageW(Some(window), REBUILD, WPARAM(0), LPARAM(0));
            }
            _ => return DefWindowProcW(window, message, wparam, lparam),
        }
        LRESULT(0)
    }
}

fn close_on_enter(controller: HWND) {
    // HWND는 스레드 사이로 옮길 수 없는 타입이라 숫자로 넘긴다.
    let controller = controller.0 as usize;
    std::thread::spawn(move || {
        let _ = std::io::stdin().read_line(&mut String::new());
        let _ = unsafe {
            PostMessageW(Some(HWND(controller as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0))
        };
    });
}

fn monitors() -> Vec<RECT> {
    unsafe extern "system" fn add(_: HMONITOR, _: HDC, area: *mut RECT, out: LPARAM) -> BOOL {
        unsafe { (*(out.0 as *mut Vec<RECT>)).push(*area) };
        true.into()
    }
    let mut areas: Vec<RECT> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut areas as isize));
    }
    areas
}

fn windows_build() -> u32 {
    let mut info = OSVERSIONINFOW {
        dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32,
        ..Default::default()
    };
    let _ = unsafe { RtlGetVersion(&mut info) };
    info.dwBuildNumber
}

fn print_memory() {
    let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
    let size = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    let result = unsafe {
        GetProcessMemoryInfo(GetCurrentProcess(), (&raw mut counters).cast(), size)
    };
    if result.is_ok() {
        let mb = |bytes: usize| bytes as f64 / 1_048_576.0;
        println!(
            "메모리: 작업 집합 {:.1}MB, 커밋 {:.1}MB",
            mb(counters.WorkingSetSize),
            mb(counters.PrivateUsage),
        );
    }
}
