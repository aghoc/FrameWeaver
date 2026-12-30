//! 창을 한 가지 색으로 채운다.

use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::core::{Interface, Result};

pub struct Gpu {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    factory: IDXGIFactory2,
}

impl Gpu {
    pub fn new() -> Result<Self> {
        let (mut device, mut context) = (None, None);
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let device: ID3D11Device = device.expect("성공했으면 장치가 있다");
            let context = context.expect("성공했으면 컨텍스트가 있다");
            let factory = device.cast::<IDXGIDevice>()?.GetAdapter()?.GetParent()?;
            Ok(Self { device, context, factory })
        }
    }

    /// 돌려준 스왑체인을 버리면 그림도 사라진다.
    pub fn fill(&self, window: HWND, color: [f32; 4]) -> Result<IDXGISwapChain1> {
        // 크기를 0으로 두면 창 크기를 따른다.
        let description = DXGI_SWAP_CHAIN_DESC1 {
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
            AlphaMode: DXGI_ALPHA_MODE_IGNORE,
            ..Default::default()
        };
        unsafe {
            let chain =
                self.factory.CreateSwapChainForHwnd(&self.device, window, &description, None, None)?;
            let buffer: ID3D11Texture2D = chain.GetBuffer(0)?;
            let mut target = None;
            self.device.CreateRenderTargetView(&buffer, None, Some(&mut target))?;
            let target = target.expect("성공했으면 렌더 타깃이 있다");
            self.context.ClearRenderTargetView(&target, &color);
            chain.Present(0, DXGI_PRESENT(0)).ok()?;
            Ok(chain)
        }
    }
}
