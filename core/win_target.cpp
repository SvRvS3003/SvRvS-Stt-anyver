// language: C++, file: win_target.cpp, target: Windows 11, MSVC
// Alt+Q paytida fokus oynasi, kiritish kursori (caret) va sichqoncha joyini saqlash;
// Send paytida aynan o'sha maydonning kursoriga Ctrl+V yuborish.
#include <windows.h>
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

int main(int argc, char** argv) {
    if (argc < 2) return 2;
    if (!strcmp(argv[1], "capture")) {
        HWND top = GetForegroundWindow();
        DWORD pid = 0;
        DWORD tid = GetWindowThreadProcessId(top, &pid);
        HWND focus = top;
        LONG caretTop = 0, caretLeft = 0, caretBottom = 0;
        bool hasCaret = false;

        GUITHREADINFO gti = {};
        gti.cbSize = sizeof(gti);
        if (GetGUIThreadInfo(tid, &gti) && gti.hwndFocus) focus = gti.hwndFocus;

        // Fokus maydoni boshqa threadda bo'lishi mumkin (Notepad, brauzerlar) - o'sha threaddan o'qiymiz.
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
        // Zaxira: WinUI/UWP ilovalarda rcCaret bo'sh bo'lsa, GetCaretPos ni sinaymiz.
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
        return 0;
    }
    if (!strcmp(argv[1], "paste") && argc >= 7) {
        HWND top = (HWND)(uintptr_t)_strtoui64(argv[2], nullptr, 10);
        HWND focus = (HWND)(uintptr_t)_strtoui64(argv[3], nullptr, 10);
        BOOL hasCaret = atoi(argv[4]) || atoi(argv[5]);
        LONG cx = (LONG)atol(argv[4]);
        LONG cy = (LONG)atol(argv[5]);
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
        if (hasCaret) {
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
