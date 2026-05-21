cài đặt visual studio code
cài đặt node.js -> chạy server local ->node server.js
cài đặt cloudflared.msi 
thiết lập các biến môi trường
copy .cloudflared 	
chạy cloudflared tunnel:
	nếu máy mới: + cloudflared tunnel create emsth-tunnel
		     + cloudflared tunnel route dns emsth-tunnel emsth.qzz.io
		     + cloudflared tunnel run emsth-tunnel
	nếu chạy thường: cloudflared tunnel run emsth-tunnel
renew domain 180 ngày 1 lần