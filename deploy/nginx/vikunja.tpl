#=======================================================================#
# List-ToDo-AI: Vikunja (127.0.0.1:3456) + Alice bridge (127.0.0.1:3500) #
#=======================================================================#

server {
	listen      %ip%:%proxy_port%;
	server_name %domain_idn% %alias_idn%;
	error_log   /var/log/%web_system%/domains/%domain%.error.log error;

	include %home%/%user%/conf/web/%domain%/nginx.forcessl.conf*;

	location ~ /\.(?!well-known\/) {
		deny all;
		return 404;
	}

	location /alice/ {
		proxy_pass http://127.0.0.1:3500;
		proxy_set_header Host $host;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		client_max_body_size 64k;
	}

	# Оформление «Чайный Мастер» (логотип, значок, скрытие лам и «При поддержке Vikunja»)
	location /branding/ {
		alias /opt/list-todo-ai/branding/;
		expires 1h;
	}

	# Значок вкладки — эмблема магазина, а не лама
	location = /favicon.ico {
		alias /opt/list-todo-ai/branding/favicon.ico;
		expires 1h;
	}

	# Свой sw.js вместо Vikunja: браузер не держит старые копии страниц (иначе лама и старые надписи «залипают»)
	location = /sw.js {
		alias /opt/list-todo-ai/branding/sw.js;
		default_type application/javascript;
		add_header Cache-Control "no-cache";
	}

	location / {
		proxy_pass http://127.0.0.1:3456;
		# Без сжатия от Vikunja, чтобы nginx мог вставить наши стили в страницу
		proxy_set_header Accept-Encoding "";
		sub_filter '</head>' '<link rel="stylesheet" href="/branding/brand.css?v=10"><script src="/branding/brand.js?v=10" defer></script></head>';
		sub_filter '<title>Vikunja</title>' '<title>Задачи · Чайный Мастер</title>';
		sub_filter 'href="/favicon.ico"' 'href="/branding/icon.svg" type="image/svg+xml"';
		sub_filter '/images/icons/apple-touch-icon-180x180.png' '/branding/icon.svg';
		sub_filter 'href="/manifest.webmanifest"' 'href="/branding/manifest.webmanifest"';
		sub_filter_once on;
		proxy_http_version 1.1;
		proxy_set_header Host $host;
		proxy_set_header X-Real-IP $remote_addr;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
		proxy_set_header X-Forwarded-Proto $scheme;
		proxy_set_header Upgrade $http_upgrade;
		proxy_set_header Connection "upgrade";
		client_max_body_size 20m;
	}

	include %home%/%user%/conf/web/%domain%/nginx.conf_*;
}
