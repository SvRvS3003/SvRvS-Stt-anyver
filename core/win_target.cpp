// language: C++, file: win_target.cpp, target: Windows 11, MSVC
// Alt+Q: fokus oynasi, matn kursori (caret) va sichqoncha joyini olish; Send: o'sha kursor joyiga Ctrl+V.
#include <windows.h>
#include <uiautomation.h>
#include <ole2.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

static bool SetClipboardUtf8(const std::string& utf8) {
    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), (int)utf8.size(), nullptr, 0);
    std::wstring wide((size_t)wlen, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, utf8.data(), (int)utf8.size(), wide.data(), wlen);
    HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, (wide.size() + 1) * sizeof(wchar_t));
    if (!mem) return false;
    wchar_t* p = (wchar_t*)GlobalLock(mem);
    memcpy(p, wide.data(), wide.size() * sizeof(wchar_t));
    p[wide.size()] = 0;
    GlobalUnlock(mem);
    if (!OpenClipboard(nullptr)) { GlobalFree(mem); return false; }
    EmptyClipboard();
    HANDLE res = SetClipboardData(CF_UNICODETEXT, mem);
    CloseClipboard();
    if (!res) GlobalFree(mem);
    return res != nullptr;
}

static void SendCtrlV() {
    INPUT in[4] = {};
    in[0].type = INPUT_KEYBOARD; in[0].ki.wVk = VK_CONTROL;
    in[1].type = INPUT_KEYBOARD; in[1].ki.wVk = 'V';
    in[2].type = INPUT_KEYBOARD; in[2].ki.wVk = 'V'; in[2].ki.dwFlags = KEYEVENTF_KEYUP;
    in[3].type = INPUT_KEYBOARD; in[3].ki.wVk = VK_CONTROL; in[3].ki.dwFlags = KEYEVENTF_KEYUP;
    SendInput(4, in, sizeof(INPUT));
}

// UI Automation TextPattern: WinUI/brauzer/Office kabi ilovalarda ham matn kursori to'rtburchagini beradi.
static bool CaretFromUia(HWND focus, HWND top, LONG* outX, LONG* outY, LONG* outH) {
    IUIAutomation* uia = nullptr;
    if (FAILED(CoCreateInstance(CLSID_CUIAutomation, nullptr, CLSCTX_INPROC_SERVER,
                                IID_IUIAutomation, (void**)&uia)) || !uia) return false;
    bool ok = false;
    IUIAutomationElement* el = nullptr;
    HRESULT hr = uia->GetFocusedElement(&el);
    if ((FAILED(hr) || !el) && focus) hr = uia->ElementFromHandle(focus, &el);
    if ((FAILED(hr) || !el) && top) hr = uia->ElementFromHandle(top, &el);
    if (el) {
        IUIAutomationTextPattern* tp = nullptr;
        IUnknown* pat = nullptr;
        if (SUCCEEDED(el->GetCurrentPattern(UIA_TextPatternId, &pat)) && pat) {
            if (SUCCEEDED(pat->QueryInterface(IID_IUIAutomationTextPattern, (void**)&tp)) && tp) {
                IUIAutomationTextRangeArray* arr = nullptr;
                if (SUCCEEDED(tp->GetSelection(&arr)) && arr) {
                    int len = 0;
                    arr->get_Length(&len);
                    if (len > 0) {
                        IUIAutomationTextRange* r = nullptr;
                        if (SUCCEEDED(arr->GetElement(0, &r)) && r) {
                            SAFEARRAY* sa = nullptr;
                            if (SUCCEEDED(r->GetBoundingRectangles(&sa)) && sa) {
                                LONG lb = 0, ub = -1;
                                SafeArrayGetLBound(sa, 1, &lb);
                                SafeArrayGetUBound(sa, 1, &ub);
                                if (ub - lb + 1 >= 4) {
                                    double* d = nullptr;
                                    if (SUCCEEDED(SafeArrayAccessData(sa, (void**)&d)) && d) {
                                        *outX = (LONG)d[0];
                                        *outY = (LONG)d[1];
                                        *outH = d[3] > 0 ? (LONG)d[3] : 18;
                                        ok = true;
                                        SafeArrayUnaccessData(sa);
                                    }
                                }
                                SafeArrayDestroy(sa);
                            }
                            r->Release();
                        }
                    }
                    arr->Release();
                }
                tp->Release();
            }
            pat->Release();
        }
        el->Release();
    }
    uia->Release();
    return ok;
}

int main(int argc, char** argv) {
    if (argc < 2) return 2;
    if (!strcmp(argv[1], "capture")) {
        CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        HWND top = GetForegroundWindow();
        DWORD pid = 0;
        DWORD tid = GetWindowThreadProcessId(top, &pid);
        HWND focus = top;
        LONG caretLeft = 0, caretTop = 0, caretBottom = 0;
        bool hasCaret = false;

        GUITHREADINFO gti = {};
        gti.cbSize = sizeof(gti);
        if (GetGUIThreadInfo(tid, &gti) && gti.hwndFocus) focus = gti.hwndFocus;

        // 1) Fokus threadining rcCaret (Win32, brauzer, Electron, Office).
        DWORD focusPid = 0;
        DWORD focusTid = GetWindowThreadProcessId(focus, &focusPid);
        GUITHREADINFO gti2 = {};
        gti2.cbSize = sizeof(gti2);
        if (GetGUIThreadInfo(focusTid, &gti2) && gti2.rcCaret.bottom > gti2.rcCaret.top) {
            POINT pt = { gti2.rcCaret.left, gti2.rcCaret.top };
            ClientToScreen(focus, &pt);
            caretLeft = pt.x;
            caretTop = pt.y;
            caretBottom = pt.y + (gti2.rcCaret.bottom - gti2.rcCaret.top);
            hasCaret = true;
        }
        // 2) UI Automation TextPattern (WinUI Notepad, UWP, brauzerlar).
        if (!hasCaret) {
            LONG ux = 0, uy = 0, uh = 0;
            if (CaretFromUia(focus, top, &ux, &uy, &uh)) {
                caretLeft = ux;
                caretTop = uy;
                caretBottom = uy + uh;
                hasCaret = true;
            }
        }
        // 3) Zaxira: GetCaretPos.
        if (!hasCaret && focusTid) {
            if (AttachThreadInput(GetCurrentThreadId(), focusTid, TRUE)) {
                POINT cp = { 0, 0 };
                if (GetCaretPos(&cp) && (cp.x || cp.y)) {
                    ClientToScreen(focus, &cp);
                    caretLeft = cp.x;
                    caretTop = cp.y;
                    caretBottom = cp.y + 18;
                    hasCaret = true;
                }
                AttachThreadInput(GetCurrentThreadId(), focusTid, FALSE);
            }
        }

        POINT mouse = { 0, 0 };
        GetCursorPos(&mouse);
        // top focus mouseX mouseY caretLeft caretTop caretBottom
        printf("%llu %llu %ld %ld %ld %ld %ld\n",
               (unsigned long long)(uintptr_t)top,
               (unsigned long long)(uintptr_t)focus,
               mouse.x, mouse.y, caretLeft, caretTop, hasCaret ? caretBottom : 0);
        CoUninitialize();
        return 0;
    }
    if (!strcmp(argv[1], "paste") && argc >= 7) {
        HWND top = (HWND)(uintptr_t)_strtoui64(argv[2], nullptr, 10);
        HWND focus = (HWND)(uintptr_t)_strtoui64(argv[3], nullptr, 10);
        LONG cx = (LONG)atol(argv[4]);
        LONG cy = (LONG)atol(argv[5]);
        BOOL hasCaret = (cx || cy);
        FILE* f = nullptr;
        if (fopen_s(&f, argv[6], "rb") != 0 || !f) return 3;
        fseek(f, 0, SEEK_END); long sz = ftell(f); fseek(f, 0, SEEK_SET);
        std::string text((size_t)sz, '\0');
        if (sz > 0 && fread(text.data(), 1, (size_t)sz, f) != (size_t)sz) { fclose(f); return 4; }
        fclose(f);
        if (!SetClipboardUtf8(text)) return 5;

        DWORD pid = 0;
        DWORD targetTid = GetWindowThreadProcessId(top, &pid);
        DWORD myTid = GetCurrentThreadId();
        BOOL attached = AttachThreadInput(myTid, targetTid, TRUE);
        if (top && IsWindow(top)) {
            if (IsIconic(top)) ShowWindow(top, SW_RESTORE);
            SetForegroundWindow(top);
        }
        if (focus && IsWindow(focus)) SetFocus(focus);
        if (hasCaret && focus) {
            POINT origin = { 0, 0 };
            ClientToScreen(focus, &origin);
            SetCaretPos(cx - origin.x, cy - origin.y);
        }
        if (attached) AttachThreadInput(myTid, targetTid, FALSE);
        Sleep(90);
        SendCtrlV();
        return 0;
    }
    return 2;
}
