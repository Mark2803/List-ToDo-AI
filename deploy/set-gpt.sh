#!/usr/bin/env bash
# Подключает нейросеть Яндекса (Yandex AI Studio) к секретарю задач.
# Спрашивает ID каталога и секретный ключ, проверяет их и записывает в /etc/list-todo-ai/alice.env.
# Ключ в git и в чат не попадает. Повторный запуск безопасен (можно сменить ключ).
set -uo pipefail
ENV=/etc/list-todo-ai/alice.env
[ -f "$ENV" ] || { echo "Нет $ENV — сначала bash deploy/install-alice.sh"; exit 1; }

read -r -p "ID каталога (начинается с b1g): " FOLDER
FOLDER=$(echo "$FOLDER" | grep -oE 'b1g[a-z0-9]{10,30}' | head -1)
[ -n "$FOLDER" ] || { echo "Не похоже на ID каталога (b1g…). Запустите ещё раз."; exit 1; }
read -r -s -p "Секретный ключ (не идентификатор! при вставке ничего не видно — это нормально): " KEY; echo
KEY=$(echo "$KEY" | tr -d '[:space:]')
[ ${#KEY} -ge 20 ] || { echo "Ключ слишком короткий — похоже, вставился идентификатор, а нужен секретный ключ."; exit 1; }

try_model() {
  curl -s -o /tmp/gpt-check.json -w '%{http_code}' --max-time 20 https://ai.api.cloud.yandex.net/v1/chat/completions \
    -H "Authorization: Api-Key $KEY" -H "OpenAI-Project: $FOLDER" -H 'Content-Type: application/json' \
    -d "{\"model\":\"gpt://$FOLDER/$1\",\"max_tokens\":20,\"messages\":[{\"role\":\"user\",\"content\":\"Ответь одним словом: готово\"}]}"
}

MODEL=""
for m in aliceai-llm-flash aliceai-llm yandexgpt-5.1; do
  code=$(try_model "$m")
  if [ "$code" = "200" ]; then MODEL=$m; break; fi
  echo "Модель $m: ответ $code — $(head -c 200 /tmp/gpt-check.json)"
  case "$code" in
    401) echo "Ключ не подошёл: проверьте, что вставили СЕКРЕТНЫЙ ключ, а не его идентификатор."; rm -f /tmp/gpt-check.json; exit 1 ;;
    403) echo "Ключу не хватает прав. Проще всего создать новый ключ в aistudio.yandex.ru (кнопка «Создать API-ключ») — у него права сразу есть."; rm -f /tmp/gpt-check.json; exit 1 ;;
  esac
done
rm -f /tmp/gpt-check.json
[ -n "$MODEL" ] || { echo "Ни одна модель не ответила. Пришлите вывод этой команды."; exit 1; }
echo "Нейросеть отвечает: модель $MODEL"

setvar() { # setvar ИМЯ ЗНАЧЕНИЕ — заменить или дописать строку в alice.env
  local tmp; tmp=$(mktemp)
  awk -v k="$1" -v v="$2" 'BEGIN{d=0} index($0, k"=")==1 {print k"="v; d=1; next} {print} END{if(!d) print k"="v}' "$ENV" > "$tmp"
  cat "$tmp" > "$ENV"; rm -f "$tmp"
}
setvar YANDEX_GPT_FOLDER_ID "$FOLDER"
setvar YANDEX_GPT_API_KEY "$KEY"
setvar YANDEX_GPT_MODEL "$MODEL"
chmod 600 "$ENV"

# Голос Яндекса для ответов на сайте (если ключ не даёт — сайт говорит голосом браузера)
tts=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 https://tts.api.cloud.yandex.net/speech/v1/tts:synthesize \
  -H "Authorization: Api-Key $KEY" --data-urlencode "text=Готово" -d lang=ru-RU -d voice=marina -d format=mp3 -d "folderId=$FOLDER")
[ "$tts" = "200" ] && echo "Голос Яндекса: работает" || echo "Голос Яндекса: недоступен с этим ключом (ответ $tts) — на сайте будет голос браузера"

systemctl restart alice-bridge && sleep 2
journalctl -u alice-bridge -n 5 --no-pager -o cat | grep -E 'Нейросеть|слушает' || true
echo "ГОТОВО: секретарь работает через нейросеть. Обновите сайт (Ctrl+F5) и попробуйте кнопку «Помощник»."
