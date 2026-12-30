Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\Users\SvRvS\TelegramSTT"
sh.Run """C:\Users\SvRvS\TelegramSTT\node_modules\electron\dist\electron.exe"" .", 0, False
