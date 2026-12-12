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

	location / {
		proxy_pass http://127.0.0.1:3456;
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
