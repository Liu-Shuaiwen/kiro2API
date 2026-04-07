@echo off
chcp 65001 >nul
echo 正在启动 Kiro2API 服务器...
start /B npm start
timeout /t 3 /nobreak >nul
echo 正在打开管理界面...
start http://localhost:3000
echo.
echo ========================================
echo  Kiro2API 管理界面已启动
echo  访问地址: http://localhost:3000
echo ========================================
echo.
echo 按任意键退出...
pause >nul
