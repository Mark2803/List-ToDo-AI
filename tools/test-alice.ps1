# Проверка навыка Алисы «Мои задачи» с компьютера (Windows PowerShell).
# Отправляет навыку те же запросы, что и Яндекс, и печатает ответы. Тестовые задачи в конце удаляются.
# Запуск:
#   $f="$env:TEMP\test-alice.ps1"; irm https://raw.githubusercontent.com/Mark2803/List-ToDo-AI/main/tools/test-alice.ps1 -OutFile $f; Set-ExecutionPolicy -Scope Process Bypass -Force; & $f
param([string]$Url = $env:ALICE_URL)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not $Url) { $Url = Read-Host 'Вставьте адрес навыка (Webhook URL: https://todo.tea-master-team.ru/alice/...)' }
$Url = $Url.Trim()
if ($Url -notmatch '^https?://.+/alice/[0-9a-f]{16,}$') { Write-Host 'Адрес не похож на адрес навыка' -ForegroundColor Red; exit 1 }

$script:state = @{}
$script:ok = 0; $script:bad = 0

# Отправить фразу. $date — разметка даты, как её присылает Яндекс: @{ start=; end=; value=@{...} }
function Say([string]$text, $date = $null, [string]$expect = '') {
  $tokens = @($text.ToLower() -split '[^a-zа-яё0-9]+' | Where-Object { $_ })
  $entities = @()
  if ($date) { $entities += @{ type = 'YANDEX.DATETIME'; tokens = @{ start = $date.start; end = $date.end }; value = $date.value } }
  $body = @{
    version = '1.0'
    meta = @{ locale = 'ru-RU'; timezone = 'Europe/Moscow'; client_id = 'test-powershell' }
    session = @{ new = $false; message_id = 1; session_id = 'test'; skill_id = 'test'; user = @{ user_id = 'test' } }
    request = @{ command = ($tokens -join ' '); original_utterance = $text; type = 'SimpleUtterance'; nlu = @{ tokens = $tokens; entities = $entities } }
    state = @{ session = $script:state }
  } | ConvertTo-Json -Depth 10
  $sw = [Diagnostics.Stopwatch]::StartNew()
  try {
    $r = Invoke-RestMethod -Uri $Url -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 10
  } catch {
    Write-Host "Вы:    $text" -ForegroundColor Cyan
    Write-Host "Ошибка: $($_.Exception.Message)" -ForegroundColor Red
    $script:bad++; return
  }
  $ms = $sw.ElapsedMilliseconds
  $script:state = if ($r.session_state) { $r.session_state } else { @{} }
  $text2 = $r.response.text
  $good = ($expect -eq '' -or $text2 -match $expect) -and $ms -lt 4500
  if ($good) { $script:ok++ } else { $script:bad++ }
  Write-Host "Вы:    $text" -ForegroundColor Cyan
  Write-Host ("Алиса: " + ($text2 -replace "`n", "`n       ")) -ForegroundColor $(if ($good) { 'Green' } else { 'Red' })
  Write-Host "       ($ms мс$(if (-not $good) { "; ожидалось: $expect" }))" -ForegroundColor DarkGray
  Write-Host ''
}

Write-Host "`n=== Проверка навыка «Мои задачи» ===`n" -ForegroundColor Yellow
Say 'помощь' -expect 'добавь задачу'
Say 'добавь задачу тест склад на завтра' @{ start = 5; end = 6; value = @{ day = 1; day_is_relative = $true } } 'Добавила «Тест склад» на завтра'
Say 'напомни тест звонок в пятницу в 18' @{ start = 6; end = 7; value = @{ hour = 18 } } 'Тест звонок.*пятницу.*18:00, напомню'
Say 'добавь задачу тест карточки в понедельник на 3 дня' -expect 'Тест карточки.*3 дня'
Say 'что у меня завтра' @{ start = 3; end = 4; value = @{ day = 1; day_is_relative = $true } } 'Тест склад'
Say 'что у меня' -expect '\d\.'
Say 'выполнил тест склад' -expect 'выполнена'
Say 'перенеси тест карточки на среду' -expect 'Перенесла «Тест карточки»'
Say 'удали задачу тест звонок' -expect 'Удалить задачу «Тест звонок»'
Say 'да' -expect 'Удалила'
Say 'выполнил полёт на марс' -expect 'Не нашла'
Say 'какая погода в москве' -expect 'Не поняла'

Write-Host '=== Уборка тестовых задач ===' -ForegroundColor Yellow
Say 'удали задачу тест карточки' -expect 'Удалить'
Say 'да' -expect 'Удалила'
Write-Host '(«Тест склад» отмечена выполненной — в списке открытых её нет; удалить можно в «Чайном мастере» → «Показать выполненные».)' -ForegroundColor DarkGray

$color = if ($script:bad -eq 0) { 'Green' } else { 'Red' }
Write-Host "`nИтог: успешно $($script:ok), с ошибкой $($script:bad)" -ForegroundColor $color
