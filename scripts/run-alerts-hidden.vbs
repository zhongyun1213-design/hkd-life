' Run the HSBC alert watcher without showing a console window.
' Called by Windows Task Scheduler (wscript.exe //B this-file).
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "D:\Apps\hkd-life-review"
shell.Run "D:\Apps\nodejs\node.exe scripts\watch-hsbc-alerts.mjs", 0, False
