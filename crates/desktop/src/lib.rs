//! 바탕화면 아이콘 뒤에 창을 넣는다.
//!
//! Windows에는 이 위치에 창을 두는 공식 API가 없다. `Progman`에 문서화되지 않은
//! 메시지를 보내 레이어를 만들고, 그 결과로 생긴 두 가지 구조 중 하나에 맞춘다.
#![cfg(windows)]

use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::{
    MapWindowPoints, RDW_ALLCHILDREN, RDW_ERASE, RDW_INVALIDATE, RedrawWindow,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, Error, PCWSTR, Result, w};

const SPAWN_LAYER: u32 = 0x052C;
const WALLPAPER_CLASS: PCWSTR = w!("FrameWeaverWallpaper");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layout {
    /// Windows 11 24H2 이후: 아이콘과 배경이 모두 `Progman`의 자식이다.
    Raised,
    /// 그 이전: 아이콘 창 뒤에 최상위 `WorkerW`가 따로 있다.
    Classic,
}

#[derive(Clone, Copy, Debug)]
pub struct Desktop {
    pub layout: Layout,
    host: HWND,
    icons: HWND,
}

impl Desktop {
    pub fn find() -> Result<Self> {
        unsafe {
            let progman = FindWindowW(w!("Progman"), None)?;
            // Explorer가 멈춰 있어도 함께 멈추지 않도록 시간을 제한한다.
            SendMessageTimeoutW(
                progman, SPAWN_LAYER, WPARAM(0xD), LPARAM(1), SMTO_ABORTIFHUNG, 1000, None,
            );

            let style = WINDOW_EX_STYLE(GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32);
            if style.contains(WS_EX_NOREDIRECTIONBITMAP) {
                let icons = FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), None)?;
                return Ok(Self { layout: Layout::Raised, host: progman, icons });
            }

            let mut found = Classic::default();
            // 찾으면 열거를 중단하는데, 그때도 오류로 돌아오므로 결과는 `found`로 판단한다.
            let _ = EnumWindows(Some(find_classic), LPARAM(&raw mut found as isize));
            if found.host.is_invalid() {
                return Err(Error::new(E_FAIL, "아이콘 뒤 레이어(WorkerW)를 찾지 못했습니다"));
            }
            Ok(Self { layout: Layout::Classic, host: found.host, icons: found.icons })
        }
    }

    /// Explorer가 다시 시작되면 두 창이 모두 사라진다.
    pub fn is_alive(&self) -> bool {
        unsafe { IsWindow(Some(self.host)).as_bool() && IsWindow(Some(self.icons)).as_bool() }
    }

    /// `area`(화면 좌표)를 덮는 창을 아이콘 바로 뒤에 만든다.
    ///
    /// 24H2 이후 구조에서는 flip 방식 스왑체인으로 그린 내용만 보인다.
    pub fn create_window(&self, area: RECT) -> Result<HWND> {
        unsafe {
            let instance = GetModuleHandleW(None)?.into();
            // 두 번째부터는 이미 등록되어 실패하지만 문제없다.
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(wallpaper_proc),
                hInstance: instance,
                lpszClassName: WALLPAPER_CLASS,
                ..Default::default()
            });
            let layered = match self.layout {
                Layout::Raised => WS_EX_LAYERED,
                Layout::Classic => WINDOW_EX_STYLE(0),
            };
            let at = self.host_coordinates(area);
            let window = CreateWindowExW(
                WS_EX_NOACTIVATE | layered,
                WALLPAPER_CLASS,
                w!("FrameWeaver"),
                WS_CHILD | WS_DISABLED | WS_CLIPSIBLINGS,
                at.left,
                at.top,
                at.right - at.left,
                at.bottom - at.top,
                Some(self.host),
                None,
                Some(instance),
                None,
            )?;
            if let Err(error) = self.show(window) {
                let _ = DestroyWindow(window);
                return Err(error);
            }
            Ok(window)
        }
    }

    fn show(&self, window: HWND) -> Result<()> {
        unsafe {
            if self.layout == Layout::Raised {
                SetLayeredWindowAttributes(window, COLORREF(0), 255, LWA_ALPHA)?;
            }
            self.place_behind_icons(window, SWP_SHOWWINDOW)
        }
    }

    fn place_behind_icons(&self, window: HWND, extra: SET_WINDOW_POS_FLAGS) -> Result<()> {
        let above = match self.layout {
            Layout::Raised => self.icons,
            Layout::Classic => HWND_TOP,
        };
        let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | extra;
        unsafe { SetWindowPos(window, Some(above), 0, 0, 0, 0, flags) }
    }

    /// Windows가 자기 배경 창을 다시 만들면 우리 창 위에 놓일 수 있다.
    /// 그런 경우 제자리로 돌리고 `true`를 돌려준다.
    pub fn restack(&self, window: HWND) -> Result<bool> {
        if self.layout != Layout::Raised || !self.is_buried(window) {
            return Ok(false);
        }
        self.place_behind_icons(window, SET_WINDOW_POS_FLAGS(0))?;
        Ok(true)
    }

    /// 아이콘과 우리 창 사이에 우리 것이 아닌 창이 있는지 본다.
    fn is_buried(&self, window: HWND) -> bool {
        let mut current = window;
        while let Ok(above) = unsafe { GetWindow(current, GW_HWNDPREV) } {
            if above == self.icons {
                return false;
            }
            if !is_ours(above) {
                return true;
            }
            current = above;
        }
        // 맨 위까지 아이콘이 없으면 우리가 아이콘보다 앞에 있다.
        true
    }

    /// 배경 창을 없앤 자리에 원래 배경을 다시 그리게 한다.
    pub fn repaint(&self) {
        unsafe {
            let _ = RedrawWindow(
                Some(self.host), None, None, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN,
            );
        }
    }

    fn host_coordinates(&self, area: RECT) -> RECT {
        let mut points = [
            POINT { x: area.left, y: area.top },
            POINT { x: area.right, y: area.bottom },
        ];
        unsafe { MapWindowPoints(None, Some(self.host), &mut points) };
        let [start, end] = points;
        RECT { left: start.x, top: start.y, right: end.x, bottom: end.y }
    }
}

fn is_ours(window: HWND) -> bool {
    let mut name = [0u16; 64];
    let length = unsafe { GetClassNameW(window, &mut name) } as usize;
    name[..length] == *unsafe { WALLPAPER_CLASS.as_wide() }
}

#[derive(Default)]
struct Classic {
    host: HWND,
    icons: HWND,
}

unsafe extern "system" fn find_classic(top: HWND, out: LPARAM) -> BOOL {
    unsafe {
        if let Ok(icons) = FindWindowExW(Some(top), None, w!("SHELLDLL_DefView"), None)
            && let Ok(host) = FindWindowExW(None, Some(top), w!("WorkerW"), None)
        {
            *(out.0 as *mut Classic) = Classic { host, icons };
            return false.into();
        }
        true.into()
    }
}

unsafe extern "system" fn wallpaper_proc(
    window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM,
) -> LRESULT {
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}
