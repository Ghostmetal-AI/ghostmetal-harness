/// Pure state machine tracking Win32 modal border-drag resize/move loops
/// (`WM_ENTERSIZEMOVE` -> `WM_WINDOWPOSCHANGED`/`WM_SIZE`/`WM_MOVE` -> `WM_EXITSIZEMOVE`)
/// so tao and WebView2 never run synchronous `SetBounds` or DOM layout thrash per drag pixel.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ResizeHoldState {
    in_sizemove: bool,
    saw_size: bool,
    saw_move: bool,
}

impl ResizeHoldState {
    pub fn on_enter_sizemove(&mut self) {
        self.in_sizemove = true;
        self.saw_size = false;
        self.saw_move = false;
    }

    pub fn should_hold_windowpos(
        &mut self,
        size_changed: bool,
        move_changed: bool,
        is_normal_state: bool,
    ) -> bool {
        if self.in_sizemove && is_normal_state && (size_changed || move_changed) {
            self.saw_size |= size_changed;
            self.saw_move |= move_changed;
            true
        } else {
            false
        }
    }

    pub fn should_hold_size(&mut self, is_restored: bool) -> bool {
        if self.in_sizemove && is_restored {
            self.saw_size = true;
            true
        } else {
            false
        }
    }

    pub fn should_hold_move(&mut self) -> bool {
        if self.in_sizemove {
            self.saw_move = true;
            true
        } else {
            false
        }
    }

    pub fn on_exit_sizemove_flags(&mut self) -> (bool, bool) {
        self.in_sizemove = false;
        (
            std::mem::replace(&mut self.saw_size, false),
            std::mem::replace(&mut self.saw_move, false),
        )
    }

    pub fn on_exit_sizemove(&mut self) -> bool {
        self.on_exit_sizemove_flags().0
    }

    pub fn should_paint_hold_bg(&self) -> bool {
        self.in_sizemove && self.saw_size
    }
}

pub fn pack_size_lparam(width: i32, height: i32) -> isize {
    let w = width.clamp(0, 0xFFFF) as u32;
    let h = height.clamp(0, 0xFFFF) as u32;
    ((h << 16) | w) as isize
}

#[cfg(windows)]
mod imp {
    use super::ResizeHoldState;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, InvalidateRect, HBRUSH,
        HDC, PAINTSTRUCT,
    };
    use windows_sys::Win32::UI::Shell::{
        DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetWindowRect, IsIconic, IsZoomed, SIZE_RESTORED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WINDOWPOS, WM_ENTERSIZEMOVE, WM_ERASEBKGND,
        WM_EXITSIZEMOVE, WM_MOVE, WM_MOVING, WM_NCDESTROY, WM_PAINT, WM_SIZE, WM_WINDOWPOSCHANGED,
    };

    // Unique subclass ID above wry's PARENT_SUBCLASS_ID (WM_USER + 0x64).
    const RESIZE_HOLD_SUBCLASS_ID: usize = 0x474D_5253;
    // Obsidian Matte Carbon (#111111) in Win32 COLORREF (0x00BBGGRR).
    const HOLD_BG_COLORREF: u32 = 0x0011_1111;

    struct SubclassData {
        state: ResizeHoldState,
        bg_brush: HBRUSH,
    }

    unsafe extern "system" fn resize_hold_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uidsubclass: usize,
        dwrefdata: usize,
    ) -> LRESULT {
        let data_ptr = dwrefdata as *mut SubclassData;
        if data_ptr.is_null() {
            return unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
        }

        match msg {
            WM_ENTERSIZEMOVE => {
                unsafe { (*data_ptr).state.on_enter_sizemove() };
                unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
            }
            WM_WINDOWPOSCHANGED => {
                if lparam != 0
                    && unsafe { IsIconic(hwnd) == 0 && IsZoomed(hwnd) == 0 }
                {
                    let pos = unsafe { &*(lparam as *const WINDOWPOS) };
                    let size_changed = (pos.flags & SWP_NOSIZE) == 0;
                    let move_changed = (pos.flags & SWP_NOMOVE) == 0;
                    if unsafe {
                        (*data_ptr)
                            .state
                            .should_hold_windowpos(size_changed, move_changed, true)
                    } {
                        return 0;
                    }
                }
                unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
            }
            WM_MOVE | WM_MOVING => {
                if unsafe { (*data_ptr).state.should_hold_move() } {
                    0
                } else {
                    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
                }
            }
            WM_SIZE => {
                let is_restored = wparam == SIZE_RESTORED as usize;
                if unsafe { (*data_ptr).state.should_hold_size(is_restored) } {
                    0
                } else {
                    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
                }
            }
            WM_ERASEBKGND => {
                let data = unsafe { &*data_ptr };
                if data.state.should_paint_hold_bg() && !data.bg_brush.is_null() {
                    let mut rect = RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    };
                    if unsafe { GetClientRect(hwnd, &mut rect) } != 0 {
                        unsafe { FillRect(wparam as HDC, &rect, data.bg_brush) };
                    }
                    1
                } else {
                    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
                }
            }
            WM_PAINT => {
                let data = unsafe { &*data_ptr };
                if data.state.should_paint_hold_bg() && !data.bg_brush.is_null() {
                    let mut ps: PAINTSTRUCT = unsafe { std::mem::zeroed() };
                    let hdc = unsafe { BeginPaint(hwnd, &mut ps) };
                    if !hdc.is_null() {
                        unsafe { FillRect(hdc, &ps.rcPaint, data.bg_brush) };
                        unsafe { EndPaint(hwnd, &ps) };
                    }
                    0
                } else {
                    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
                }
            }
            WM_EXITSIZEMOVE => {
                let (had_size, had_move) = unsafe { (*data_ptr).state.on_exit_sizemove_flags() };
                let res = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
                if had_size || had_move {
                    let mut wr = RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    };
                    if unsafe { GetWindowRect(hwnd, &mut wr) } != 0 {
                        let mut flags = SWP_NOZORDER | SWP_NOACTIVATE;
                        if !had_size {
                            flags |= SWP_NOSIZE;
                        }
                        if !had_move {
                            flags |= SWP_NOMOVE;
                        }
                        let wp = WINDOWPOS {
                            hwnd,
                            hwndInsertAfter: std::ptr::null_mut(),
                            x: wr.left,
                            y: wr.top,
                            cx: wr.right - wr.left,
                            cy: wr.bottom - wr.top,
                            flags,
                        };
                        let _ = unsafe {
                            DefSubclassProc(
                                hwnd,
                                WM_WINDOWPOSCHANGED,
                                0,
                                &wp as *const WINDOWPOS as LPARAM,
                            )
                        };
                        let _ = unsafe { InvalidateRect(hwnd, std::ptr::null(), 0) };
                    }
                }
                res
            }
            WM_NCDESTROY => {
                unsafe {
                    RemoveWindowSubclass(
                        hwnd,
                        Some(resize_hold_subclass_proc),
                        RESIZE_HOLD_SUBCLASS_ID,
                    );
                }
                let res = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
                let boxed = unsafe { Box::from_raw(data_ptr) };
                if !boxed.bg_brush.is_null() {
                    unsafe {
                        DeleteObject(boxed.bg_brush);
                    }
                }
                res
            }
            _ => unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) },
        }
    }

    pub fn install(window: &tauri::WebviewWindow) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = raw_hwnd.0 as HWND;
        if hwnd.is_null() {
            return;
        }
        let bg_brush = unsafe { CreateSolidBrush(HOLD_BG_COLORREF) };
        let data = Box::new(SubclassData {
            state: ResizeHoldState::default(),
            bg_brush,
        });
        let raw_ptr = Box::into_raw(data);
        let ok = unsafe {
            SetWindowSubclass(
                hwnd,
                Some(resize_hold_subclass_proc),
                RESIZE_HOLD_SUBCLASS_ID,
                raw_ptr as usize,
            )
        };
        if ok == 0 {
            let boxed = unsafe { Box::from_raw(raw_ptr) };
            if !boxed.bg_brush.is_null() {
                unsafe {
                    DeleteObject(boxed.bg_brush);
                }
            }
        }
    }
}

pub fn install_resize_hold(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    imp::install(window);
    #[cfg(not(windows))]
    let _ = window;
}

#[cfg(test)]
mod tests {
    use super::{pack_size_lparam, ResizeHoldState};

    #[test]
    fn move_without_resize_does_not_flush() {
        let mut state = ResizeHoldState::default();
        assert!(!state.should_hold_size(true));
        assert!(!state.should_paint_hold_bg());

        state.on_enter_sizemove();
        assert!(!state.should_paint_hold_bg());
        assert!(!state.on_exit_sizemove());
        assert!(!state.should_hold_size(true));
    }

    #[test]
    fn drag_resize_holds_restored_sizes_and_flushes_once() {
        let mut state = ResizeHoldState::default();
        state.on_enter_sizemove();

        assert!(state.should_hold_size(true));
        assert!(state.should_paint_hold_bg());
        assert!(state.should_hold_size(true));

        assert!(state.on_exit_sizemove());
        assert!(!state.should_paint_hold_bg());
        assert!(!state.should_hold_size(true));
        assert!(!state.on_exit_sizemove());
    }

    #[test]
    fn windowpos_tracks_move_resize_and_skips_abnormal_states() {
        let mut state = ResizeHoldState::default();
        assert!(!state.should_hold_windowpos(true, true, true));
        assert!(!state.should_hold_move());

        state.on_enter_sizemove();
        assert!(!state.should_hold_windowpos(true, false, false));
        assert!(!state.should_hold_windowpos(false, false, true));

        assert!(state.should_hold_windowpos(false, true, true));
        assert!(!state.should_paint_hold_bg());
        assert_eq!(state.on_exit_sizemove_flags(), (false, true));

        state.on_enter_sizemove();
        assert!(state.should_hold_windowpos(true, true, true));
        assert!(state.should_paint_hold_bg());
        assert!(state.should_hold_move());
        assert_eq!(state.on_exit_sizemove_flags(), (true, true));
        assert_eq!(state.on_exit_sizemove_flags(), (false, false));
    }

    #[test]
    fn minimized_and_maximized_sizes_are_never_held() {
        let mut state = ResizeHoldState::default();
        state.on_enter_sizemove();
        assert!(!state.should_hold_size(false));
        assert!(!state.should_paint_hold_bg());
        assert!(!state.on_exit_sizemove());
    }

    #[test]
    fn pack_size_lparam_packs_and_clamps_dimensions() {
        assert_eq!(pack_size_lparam(1280, 840), ((840isize) << 16) | 1280);
        assert_eq!(pack_size_lparam(-10, -5), 0);
        assert_eq!(
            pack_size_lparam(99_999, 70_000),
            ((0xFFFFisize) << 16) | 0xFFFF
        );
    }
}
