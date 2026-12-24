#!/bin/bash
# 直接启动本地服务（非 App 模式）：界面源码在 src/web，真实数据在 data。
cd "$(dirname "$0")/src/web" || exit 1
export WB_WEB_DIR="$(dirname "$0")/src/web"
export WB_DATA_DIR="$(dirname "$0")/data"
echo "正在启动个人工作台…（关闭此窗口即停止服务）"
echo ""
python3 -u server.py 2>&1 | tee /tmp/wb_launch.log
echo ""
echo "服务已退出。按任意键关闭窗口。"
read -n 1
