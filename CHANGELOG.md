# Изменения

Все заметные изменения SafeDrop. Новые записи — сверху. Каждый коммит дописывает сюда, что добавлено и что починено (раздел «Не выпущено»), а при выпуске раздел получает номер версии.

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/).

## [Не выпущено]

## [0.3.57] — 2027-01-01

### Добавлено
- Кнопка «Проверить обновления» в настройках, в разделе «Обновления и о программе». Она работает, даже если галочка «Искать обновления» снята.

### Исправлено
- Если сервер недоступен, сообщения, картинки, файлы и звонки снова идут напрямую. Раньше друг, с которым познакомились через сервер, без сервера был недоступен: SafeDrop не знал его прямого адреса. Теперь компьютеры сами сообщают друг другу адреса в домашней сети и Radmin, пока сервер работает. Нужна новая версия у обоих, вы должны были переписываться и хотя бы раз побыть на сервере одновременно. Без сервера нужна общая сеть: Radmin VPN или одна домашняя.
- Друг больше не показывается «в сети» по адресу, на который нельзя отправить сообщение.
- Если скан нашёл в сети друга, который уже есть в контактах через сервер, второй контакт не появляется.
- Выбранный для скана адаптер больше не выпадает из скана, когда роутер выдал компьютеру новый адрес.
- Если прямого адреса друга нет, а сервер недоступен, SafeDrop так и пишет.
- «Автозапуск», «Сворачивать в трей», «Автоприём файлов от доверенных» и лимит автоприёма сохраняются сразу. Раньше после перезапуска они возвращались к старым значениям.
- Автозапуск вместе с Windows работает. Раньше галочка ничего не делала.
- Из группы снова можно выйти, и её можно удалить: вопрос с подтверждением открывался под окном группы.
- Качество и частота кадров видео на фоне меняются. Раньше список сразу возвращался к старому значению.
- Сервер (версия 0.1.1): закончившийся звонок сразу освобождает своё место. Раньше сервер помнил его ещё десять минут, и после нескольких коротких звонков подряд следующий мог не соединиться.

### Безопасность
- Присланному адресу SafeDrop не верит на слово: он запоминается, только если на нём отвечает компьютер с тем же ключом. Адресами SafeDrop обменивается только с теми, кому ты писал сам (лично или в общей группе) или кого отметил звёздочкой, и только по зашифрованному соединению. Кто просто зашёл на тот же сервер, их не получит.
- Первое знакомство по прямому адресу теперь тоже идёт по зашифрованному соединению, если у друга версия 0.3.26 или новее.

### English
- A "Check for updates" button in the settings, under "Updates and about". It works even when automatic checking is turned off.
- When the server is unavailable, messages, pictures, files and calls go directly again. Before, a friend you met through the server could not be reached without it, because SafeDrop did not know their direct address. Now the computers tell each other their home network and Radmin addresses while the server is up. Both sides need the new version, must have written to each other, and must be on the server at the same time at least once. Without the server you still need a shared network: Radmin VPN or the same home network.
- A friend is no longer shown as online at an address that messages cannot be sent to.
- If a scan finds a friend who is already in your contacts through the server, no second contact appears.
- The network adapter you chose for scanning no longer drops out of the scan when the router gives the computer a new address.
- If there is no direct address for a friend and the server is unavailable, SafeDrop now says so.
- SafeDrop does not take a received address on trust: it is remembered only if a computer with the same key answers there. Addresses are exchanged only with people you have written to yourself (privately or in a shared group) or marked with a star, and only over an encrypted connection. Someone who merely joined the same server does not get them.
- The first contact at a direct address is now encrypted too, if the friend has version 0.3.26 or newer.
- "Autostart", "Minimize to tray", "Auto-accept files from trusted contacts" and the auto-accept limit are saved right away. Before, they went back to the old values after a restart.
- Starting together with Windows works. Before, the checkbox did nothing.
- You can leave or delete a group again: the confirmation question used to open underneath the group window.
- The quality and frame rate of the background video can be changed. Before, the list jumped back to the old value at once.
- Server (version 0.1.1): a finished call frees its place at once. Before, the server kept it for ten more minutes, so after several short calls in a row the next one could fail to connect.

## [0.3.56] — 2026-12-27 (hotfix)

### Исправлено
- Установщик больше не останавливается на ошибке «Error opening file for writing … safedrop-shell-….dll», когда ту же версию ставят поверх. Этот файл меню «Отправить в SafeDrop» держит открытым Проводник.

### Безопасность
- Голосовые и видео от удалённого контакта больше не принимаются без вопроса.
- Голосовые и видео без вопроса принимаются только от тех, кому ты писал сам. Раньше хватало «твоих» сообщений, которые вернулись из истории собеседника, а их можно подделать. Если после переустановки переписка вернулась от друга, SafeDrop будет спрашивать, пока ты ему что-нибудь не напишешь.
- Другой участник звонка не может помешать чужому показу экрана открыться у тебя.

### English
- The installer no longer stops with "Error opening file for writing … safedrop-shell-….dll" when you install the same version again. Explorer keeps this file open for the "Send to SafeDrop" menu.
- Voice messages and videos from a contact you deleted are no longer accepted without asking.
- Voice messages and videos are accepted without asking only from people you have written to yourself. Before, "your" messages restored from the other person's history were enough, and those can be faked. If a chat came back from a friend after a reinstall, SafeDrop asks until you write something to them.
- Another person in a call can no longer stop someone else's screen share from opening on your side.

## [0.3.55] — 2026-12-27

### Добавлено
- Если во время звонка с одним человеком SafeDrop вылетел или пропала связь, в звонок можно вернуться в течение минуты. Второй остаётся в звонке и ждёт. После запуска SafeDrop покажет окно «Вернуться в звонок». Если программа не закрывалась, а пропадала только связь, звонок восстановится сам. Не вернулся за минуту — звонок завершается. Если трубку положили сами, звонок завершается сразу, как раньше. Нужна новая версия у обоих.

### Исправлено
- Звонок взяли на компьютере, а потом сбросили на телефоне — разговор больше не обрывается. Раньше у звонившего звонок мог завершиться, а на компьютере оставалась тишина. Случалось, если связь с сервером на секунду пропадала или друг был записан по прямому адресу (Radmin, локальная сеть).
- Телефон перестаёт звонить, когда трубку взяли на компьютере, даже если друг записан по прямому адресу или SafeDrop на телефоне закрыт.
- Во время звонка под именем друга видно, в какую игру он играет.
- Контакт снова можно удалить: правой кнопкой мыши по нему, «Удалить контакт». Скан сети и сервер его не вернут. Он появится снова, только если сам напишет, позвонит или пришлёт файл. Вернуть его самому можно кнопкой добавления контакта: впиши его ник.
- Свой телефон или второй компьютер с тем же аккаунтом больше не появляется в контактах. Раньше в каждой новой сети он добавлялся ещё раз. Старые копии убираются сами.
- Когда друг отключается, в подсказке видно его имя, а не длинный номер.
- Из «Файлы и передачи» можно вернуться в чат: кнопкой «Вернуться в чат», клавишей Esc или щелчком по любому чату в списке. Раньше выйти можно было только через экран звонка.
- Звёздочку доверенного снова можно поставить и убрать: правой кнопкой мыши по контакту. Раньше кнопка была только в карточке контакта, а её на компьютере не видно.

### Безопасность
- На Windows данные SafeDrop на диске теперь зашифрованы: чаты, картинки из них, контакты, история звонков, настройки, пароль сервера и ключ этого компьютера. Открыть их можно только под твоей учётной записью Windows. Старые файлы шифруются сами при первом запуске. После этого версию 0.3.54 и старше ставить поверх нельзя: она эти данные не прочитает. Папка данных, скопированная на другой компьютер, тоже не откроется. Полученные файлы в LoadDrop лежат как раньше, без шифрования.
- Плеер YouTube в совместном просмотре работает отдельно от SafeDrop. Раньше в главное окно загружался скрипт с youtube.com, и если бы его подменили, он получил бы доступ к чатам и файлам. Заодно главному окну запрещено запускать любые чужие скрипты.
- Видео по ссылке в чате загружается только после нажатия. Раньше оно начинало грузиться само, и сайт видел твой IP-адрес.
- Чужой экран открывается сам только от участника твоего звонка. Если экран показывают без звонка, SafeDrop сначала спросит, а показ от того, кому ты никогда не писал, не откроет.
- Голосовые и видео из чата принимаются без вопроса только от тех, кому ты сам писал, до 20 МБ за файл и до 200 МБ в сутки от одного человека. Раньше незнакомцу хватало одного сообщения, а общего предела не было. Для доверенных контактов (со звёздочкой) по-прежнему действует настройка автоприёма.

### English
- If SafeDrop crashes or the connection drops during a one-to-one call, you can return to it within a minute. The other person stays in the call and waits. When SafeDrop starts again, it shows "Return to call". If only the connection was lost, the call reconnects by itself. After a minute the call ends. Hanging up still ends the call right away. Both people need this version.
- Answering a call on the computer and then declining it on the phone no longer breaks the call. It could end for the caller while the computer stayed in a silent call. This happened after a short loss of the server connection, or when the friend was saved by a direct address (Radmin, local network).
- The phone stops ringing once the call is answered on the computer, even if the friend is saved by a direct address or SafeDrop is closed on the phone.
- During a call you can see which game your friend is playing, under their name.
- You can delete a contact again: right-click it and choose "Delete contact". The network scan and the server will not bring it back. It returns only if that person writes, calls or sends you a file. To bring it back yourself, use the add contact button and type their nickname.
- Your own phone or second computer with the same account no longer shows up as a contact. Before, it was added again in every new network. Old copies are removed automatically.
- When a friend disconnects, the notice shows their name instead of a long number.
- You can get back to the chat from "Files and transfers": with the "Back to chat" button, with Esc, or by clicking any chat in the list. Before, the only way out was through the call screen.
- You can mark a contact as trusted (the star) or remove the mark again: right-click the contact. The old button was in a card that is not visible on a computer.
- **On Windows, SafeDrop data on disk is now encrypted:** chats, their images, contacts, call history, settings, the server password and this computer's key. Only your Windows account can open it. Old files are encrypted on the first start. After that, do not install 0.3.54 or older over it: those versions cannot read the data. A data folder copied to another computer will not open either. Received files in LoadDrop are not encrypted, as before.
- The YouTube player in "watch together" is now separate from SafeDrop. Before, a script from youtube.com was loaded into the main window. The main window can no longer run any outside scripts.
- A video link in a chat loads only after you click it. Before, it started loading by itself and the site saw your IP address.
- Someone else's screen opens by itself only if they are in a call with you. Outside a call SafeDrop asks first, and ignores people you have never written to.
- Voice messages and videos from a chat are accepted without asking only from people you have written to, up to 20 MB per file and 200 MB a day per person. Trusted contacts (with a star) still follow the auto-accept setting.

## [0.3.54] — 2026-12-24

### Исправлено
- Если ответить на групповой звонок на телефоне, теперь в него можно войти и с компьютера: в группе видна кнопка «Присоединиться», и звонок переходит на компьютер. Раньше компьютер не знал, что звонок идёт: участники сообщают о нём только тем, кого в нём нет, а ты для них уже был в звонке. На другом устройстве звонок при этом завершается сам, если там стоит версия с этим исправлением.
- После обрыва связи можно вернуться в групповой звонок и тогда, когда все соединены через сервер. Исправление из 0.3.53 работало только при прямой связи: сообщение «в группе идёт звонок» с серверными адресами SafeDrop отбрасывал, потому что они длиннее, чем он ожидал.
- Группе можно перезвонить сразу после прошлого звонка. Раньше через сервер SafeDrop ещё до минуты считал старый звонок живым: пробовал войти в него, и никому не звонило.
- Если двое в группе одновременно начинали соединяться друг с другом, они могли до полуминуты висеть на «подключается…» и не слышать друг друга. Теперь повторное приглашение не рвёт уже начатое соединение.
- Если отбой участника потерялся, он пропадает из звонка сам, примерно через минуту. Раньше его плитка с подписью «нет связи» висела до конца разговора.
- В истории звонков больше не обрезаются серверные адреса участников.
- Если участник группового звонка перешёл на другое устройство, идущая демонстрация открывается ему и там.

### English
- **A group call answered on your phone can now be picked up on the computer.** The group shows a "Join" button, and the call moves to the computer. Before, the computer did not know the call was running and started a new one that nobody answered.
- The device you moved from leaves the call by itself if it has this version. On an older version, hang up there by hand; the call on the computer keeps going.
- **You can get back into a group call after a dropped connection when everyone is connected through the server.** The fix in 0.3.53 only worked over a direct connection.
- You can call a group again right after the previous call. Before, through the server, SafeDrop tried to join the finished call for up to a minute and it rang for nobody.
- Two members who started connecting to each other at the same moment could hang on "connecting…" and not hear each other. Fixed.
- If a member's hang-up gets lost, they disappear from the call after about a minute. Before, their tile stayed until the end of the call.
- Call history no longer cuts off the server addresses of members.
- A screen share that is already running opens on the device you moved to.

## [0.3.53] — 2026-12-22

### Исправлено
- «Микрофон заблокирован» теперь говорит, кто именно закрыл микрофон: какой переключатель выключен в настройках Windows («Доступ к микрофону», «Разрешить приложениям…», «Разрешить классическим приложениям…», запрет для самого SafeDrop) или запрет администратора. Если в Windows всё включено, окно подсказывает проверить антивирус. Рядом кнопка, которая открывает нужную страницу настроек, и ответ системы. Сам SafeDrop свой микрофон по-прежнему не запрещает.
- Если участник вышел из звонка, его демонстрация закрывается у всех, а твоя демонстрация ему останавливается. Раньше так было не всегда: если он пропадал из сети или его отбой терялся, показ продолжал идти. Теперь показ, начатый в звонке, гаснет и сам, если звонка больше нет.
- Кто вошёл в групповой звонок позже или вернулся после обрыва связи, сразу видит уже идущие демонстрации и камеры. Раньше их видели только те, кто был в звонке, когда показ начался.
- После обрыва связи можно снова войти в групповой звонок. Раньше SafeDrop, не зная, что звонок ещё идёт, начинал новый, и все остальные отвечали «занято». Теперь участники звонка сообщают, что он идёт, и SafeDrop сам входит в него. Повторное соединение с участником, у которого пропадала связь, тоже стало надёжнее.
- Название и аватарка группы доходят до всех участников. Новая группа теперь появляется у них сразу после создания, вместе с названием и аватаркой. Раньше она появлялась только с первым сообщением, а аватарка, поставленная при создании, терялась. Если участник был недоступен в момент изменения, SafeDrop пробует отправить ещё раз. Сообщение от участника со старым названием больше не возвращает группе прежнее имя.

### Безопасность
- Обновлена библиотека cookie (0.18.2 → 0.18.3), которую тянет Tauri: в старой версии было предупреждение об уязвимости. На работу SafeDrop это не влияло: зашифрованные cookie он не использует.
- В сообщении «в группе идёт звонок» SafeDrop теперь учитывает только участников этой группы. Раньше участник мог вписать туда чужие адреса, и при входе в звонок SafeDrop позвонил бы и им.

### English
- **"Microphone blocked" now says what blocked it**: which Windows switch is off (microphone access, apps, desktop apps, or SafeDrop itself) or an administrator policy. If everything in Windows is on, it suggests checking the antivirus. A button opens the right Windows settings page.
- **Screen sharing stops when a member leaves the call.** Before, if someone dropped off the network or their hang-up was lost, their screen share kept running. A share started in a call now also stops by itself when the call is over.
- **Late joiners see running screen shares and cameras.** Before, only people who were in the call when the share started could see it. The same goes for someone who comes back after a dropped connection.
- **You can get back into a group call after the connection drops.** Before, SafeDrop did not know the call was still going, started a new one, and everyone answered "busy". Now SafeDrop joins the running call by itself.
- **Group name and picture reach every member.** A new group now shows up for members right after it is created, with its name and picture. Before, it appeared only with the first message, and a picture set at creation was lost. If a member was offline during a change, SafeDrop sends it again. A message from someone with the old name no longer brings the old name back.
- Security: a "group call is running" message now counts only members of that group. Before, a member could list other addresses there, and SafeDrop would call them too on joining.
- Security: the cookie library used by Tauri is updated to 0.18.3 (a vulnerability warning; SafeDrop was not affected).

## [0.3.52] — 2026-12-20

### Добавлено
- SafeDrop обновляется сам, без вопроса, если вышло уже две новые версии или больше. Он ждёт, пока закончатся звонок, игра, передача файла или браузер и пока ты минуту ничего не трогаешь в окне. Выключить можно галочкой «Обновлять автоматически» в «Обновления и о программе». Если отстал на одну версию, всё как раньше: зелёная кнопка и вопрос.
- Качество видео на фоне (480p, 720p, 1080p или как в файле) и число кадров в секунду (15, 24, 30, 60 или как в файле) можно выбрать в «Оформлении», рядом с выбором фона. Чем меньше, тем меньше памяти занимает SafeDrop.

### Исправлено
- Если обновление не установилось, SafeDrop запускается снова на прежней версии, а не остаётся закрытым.
- SafeDrop занимает меньше памяти:
  - закрытое окно браузера раньше просто пряталось и держало больше 100 МБ до выхода из SafeDrop. Теперь через минуту после закрытия оно выгружается. Если открыть его раньше, всё появится сразу, как и было;
  - видео для фона больше 720p или с частотой выше 30 кадров один раз уменьшается до 720p и 30 кадров (или до того, что выбрано в «Оформлении»), и видеокарте не нужно держать кадры 4K. Сам файл не меняется, копия лежит в папке данных SafeDrop. Ролики длиннее трёх минут играют как есть;
  - если окно на основном экране не в фокусе и мышка не над ним, видеофон встаёт на паузу, а через 20 секунд возвращается лишняя память. На втором экране видео продолжает играть;
  - картинки в чате, до которых ещё далеко прокручивать, не занимают память. Когда к ним подходишь, они возвращаются сами;
  - когда окно свёрнуто или спрятано в трей, видеофон выгружается, а лишняя память возвращается системе. Сообщения и звонки приходят как обычно.

### English
- **Less memory.**
  - The built-in browser is unloaded a minute after you close it. It used to hold more than 100 MB until you quit SafeDrop.
  - A large background video is converted once into a lighter copy, 720p and 30 frames by default. Your file does not change. Videos longer than three minutes play as they are.
  - Chat pictures far from the part you are reading are not loaded until you scroll near them.
  - When the window is minimized or in the tray, the background video is unloaded and spare memory goes back to Windows. Messages and calls still arrive.
- **Background video quality.** Choose the quality (480p, 720p, 1080p or same as the file) and the frames per second (15, 24, 30, 60 or same as the file) in the appearance settings, next to the background. Lower values use less memory.
- **The background video pauses** when SafeDrop is on the main screen, not in focus and the pointer is not over it. On a second screen it keeps playing.
- **Automatic updates.** If you are two or more versions behind, SafeDrop updates without asking. It waits until a call, game, file transfer or browser session is over and you have not touched the window for a minute. You can turn this off with the **Update automatically** checkbox in the updates section of Settings.
- Fixed: if an update fails to install, SafeDrop starts again on the old version instead of staying closed.

## [0.3.51] — 2026-12-18

### Добавлено
- Картинку из чата можно скопировать или сохранить: правой кнопкой по ней или кнопками вверху, когда она открыта на весь экран.
- При первом запуске SafeDrop спрашивает язык и показывает короткое обучение с живыми картинками и подсказками у кнопок: что где находится, куда нажимать и где менять тему, фон, цвета, экран звонка и звуки. Пройти его ещё раз можно в «Настройки → Язык».
- Звонки видны прямо в чате: завершённый зелёным, а пропущенный, отклонённый и без ответа красным. Видно, кто начал звонок и сколько он длился. Отдельной истории звонков в настройках больше нет, старые записи перешли в чаты.
- Если в группе идёт звонок, над чатом видно, кто в нём сейчас, даже если ты ещё не вошёл. Там же кнопка «Присоединиться».
- Если трубку не взяли за минуту, звонок прекращается, а тому, кому звонили, приходит уведомление о пропущенном. Из группового звонка такой человек пропадает. Вошёл участник или вышел, это видно сразу.
- Звонок, пришедший, пока ты говоришь с другим, тоже попадает в пропущенные.
- На время обучения появляется тестовый друг с перепиской и звонками, чтобы было на чём показать чат, даже если контактов ещё нет. В конце он рассыпается и исчезает.
- В обучении можно сразу выбрать аватарку.
- Контакт можно переименовать карандашом: он появляется, когда наводишь мышку на контакт или открываешь чат с ним. Новое имя видно только тебе.
- Отдельную игру или программу можно скрыть от друзей: «Настройки → Профиль → Статус». Туда же ведёт нажатие на игру под своим ником. Если запущено несколько игр, друзья увидят ту, которую ты не скрывал.
- Новое окно группы: аватарка, название и список людей с отметками. Людей в уже созданную группу можно добавить кнопкой вверху её чата, нажатием на её название или правой кнопкой по группе.

### Исправлено
- У контактов показывалось сразу два ника. Теперь один: имя, которое ты задал, а если не задавал, то ник друга. То же имя стоит в чате, уведомлениях и звонках. Сотри своё имя, и вернётся ник друга.
- Имя компьютера друга больше не подставляется вместо его ника.
- Участник группы, которого нет у тебя в контактах, не может показаться под именем твоего друга, взяв его ник.
- Переименовать друга на компьютере было нельзя: кнопка пропала вместе со старой панелью.
- В подсказках пустого списка контактов и групп были старые значки, теперь они такие же, как на кнопках.
- В существующую группу нельзя было добавить участника: на компьютере пропала кнопка.
- При сохранении группы, созданной другом, можно было случайно выйти из неё самому и убрать участников, которых нет в твоих контактах.
- Камера больше не включается при каждом открытии настроек, только в разделе «Звонки», где видно её картинку.
- Кнопка «Копировать» у открытой картинки не работала с картинками JPEG, а в чате они почти все такие.

### English
- **First-run tour.** SafeDrop asks for your language, then shows you around: where things are, how to write, call and send files, and where to change the theme, background, colors and sounds. A test friend appears for the tour and disappears at the end. You can choose your profile picture right there. To take the tour again, open **Settings → Language**.
- **Calls in the chat.** Finished calls are green; missed, declined and unanswered ones are red. You can see who called and how long it lasted. The separate call history in Settings is gone, and old entries have moved to the chats.
- **Group calls.** You can see who is in the call before you join, with a **Join** button above the chat.
- **One-minute ringing.** If nobody answers within a minute, the call stops and the other person gets a missed call notification. In a group call, anyone who didn't answer is dropped from the call.
- **Pictures.** Copy or save a picture straight from the chat: right-click it, or use the buttons at the top when it is open.
- **Rename a contact** with the pencil that appears when you point at the contact or open the chat. Only you see the new name.
- **Hide a game or an app** from friends in **Settings → Profile → Status**.
- **New group window.** You can add people to an existing group with the button at the top of its chat.
- Fixed: contacts showed two names at once. Now you see the name you gave them, or their own nickname if you didn't give one.
- Fixed: on a computer there was no way to rename a contact or add people to an existing group.
- Fixed: saving a group made by a friend could make you leave it and remove members who are not in your contacts.
- Fixed: the camera turned on every time you opened Settings. Now it only turns on in the **Calls** section.
- Fixed: the **Copy** button didn't work with JPEG pictures.

## [0.3.50] — 2026-12-17

### Исправлено
- В 0.3.49 статус «во что играю» не уходил друзьям, а внизу время от времени всплывала ошибка «isPhoneUi is not defined». Из-за неё же каждые 15 секунд не отправлялся и обычный статус («в звонке», «показывает экран»).

### Изменено
- Код сервера разложен по файлам поменьше: запуск, настройки, ключи и TLS, список подключённых, соединения, ограничения, тесты. Раньше почти всё было в одном файле на 1300 строк. Сервер работает так же, обновлять его не обязательно.

### English
- Friends can now see what game you are playing. In 0.3.49 the status was never sent, and the error "isPhoneUi is not defined" kept popping up.
- "In a call" and "sharing the screen" reach your friends again. The same error was blocking them.
- The server code is split into smaller files. The server works the same, so there is no need to update it.

## [0.3.49] — 2026-12-12

### Добавлено
- Под именем контакта видно, во что он играет: иконка, название и сколько игра уже запущена. Раньше там были пинг и ключ сервера, они остались в карточке контакта и в шапке чата.
- Своя игра видна внизу слева, под твоим ником.
- SafeDrop узнаёт игры из Steam и Epic и те, что знает сама Windows. Другие программы не показываются.
- Игру видят только доверенные контакты (со звёздочкой). Выключить можно в «Настройки → Профиль → Статус». Чтобы видеть игры друг друга, обновиться нужно обоим.
- В README подробный список всего, что умеет SafeDrop: файлы, чат, группы, звонки, связь, оформление и остальное. По-английски и по-русски. Заодно исправлено описание голосовых: на компьютере кнопку микрофона нажимают, а не держат.

### Исправлено
- В README вернулись значки вверху: версия, Windows, Tauri, Rust и лицензия.

### English
- You can see what a contact is playing right under their name: the icon, the name and how long the game has been running. The ping and server key that used to be there are still in the contact card and the chat header.
- Your own game is shown at the bottom left, under your nickname.
- SafeDrop recognizes games from Steam and Epic and the ones Windows knows about. Other programs are not shown.
- Only trusted contacts (with a star) see your game. You can turn it off in **Settings → Profile → Status**. Both of you need this version to see each other's games.
- README: a full list of features in English and Russian, and the badges are back at the top.

## [0.3.48] — 2026-12-11

### Добавлено
- Английский язык интерфейса — теперь он стоит по умолчанию. Переключить на русский можно в «Настройки → Язык», это первый пункт настроек. Системные уведомления (звонок, файл, обновление) тоже идут на выбранном языке.
- README переписан проще и понятнее: как поставить, как подключиться к друзьям, как пользоваться и что SafeDrop умеет. Сначала идёт английская часть, ниже русская. Скриншоты пересняты с английским интерфейсом, демо-режим в браузере тоже говорит на выбранном языке.

### Исправлено
- Временный видеофон для скриншотов README больше не может случайно попасть в репозиторий: файл добавлен в `.gitignore`.
- Длинные подсказки в настройках стали короче и проще: про режим связи, телефон, обновления, шумодав, пункт в Проводнике и другие.
- В полноэкранных настройках выбранный раздел слева читается при любой теме: раньше при светлом акценте он сливался в белое на белом.
- README обновлён под 0.3.47: возможности, разделы настроек, новые скриншоты с оформлением автора; тема автора в `themes/` — текущая.

## [0.3.47] — 2026-12-10

### Добавлено
- Режим связи выбирать больше не нужно. Сервер подключён — чаты, файлы и звонки идут через него; сервера нет или он недоступен — SafeDrop сам работает напрямую (LAN, Radmin VPN). Друг без сервера тоже на связи: с ним SafeDrop говорит напрямую, а в звонке с ним ищет и прямой путь. В шапке видно, как SafeDrop соединяется сейчас: «Сервер» или «Напрямую». Кнопка «Перейти на P2P» стала «Отключиться».
- Голосовые и видео в чате больше не приходят как файл, который можно «не принять»: у собеседника они принимаются сами (до 50 МБ и от того, с кем уже есть переписка или общая группа; больше или от незнакомого — с обычным вопросом). Сообщение появляется сразу, а файл догружается следом — в группе всем одновременно, а не по очереди. Чтобы так работало, новая версия нужна и у получателя; у старой версии голосовое придёт как раньше, с вопросом.

- Чат рядом со звонком: кнопка «Чат» на панели звонка открывает переписку этой группы или собеседника (только сообщения и поле ввода) на правой половине окна — писать можно, не выходя из большого экрана звонка. Странная белая кнопка вверху экрана звонка убрана, «Чат» убран из меню «…».
- Звук, когда кладёшь трубку или отклоняешь звонок: на выбор «Мягкий», «Перелив», «Щелчок», «Гудки» или без звука (Настройки → Звонки и звук).

- Новые иконки кнопок — набор «System UI Line Icons» (CoreyGinnivan, общественное достояние): микрофон, звук, камера, демонстрация экрана, чат, «ещё», громкости, браузер и «смотреть вместе», файлы, настройки, поиск, корзина, группа, добавить контакт, скан сети, «Сервер» / «Напрямую» в шапке. Иконки крупнее прежних и с более толстой линией; «Браузер вместе» — глобус, у «Создать группу» нет плашки. На экране звонка справа вверху — кнопка «Свернуть». Весь набор (420 иконок) лежит в design/system-ui-line-icons.

### Исправлено
- Меньше одинаковых кнопок: звонок завершается кнопкой на голосовой полосе или на экране звонка (кнопка «Завершить» в шапке чата и в панели громкостей убрана), «Позвонить» — в шапке чата, файл — скрепкой в поле ввода или перетаскиванием (дубли в шапке и в карточке контакта убраны). С экрана звонка убраны неработающие значки «ВКЛЮЧЕНО», «Закреплённые», «Участники» и «Профиль».
- Понятные ошибки: вместо сырого текста вроде «connect …: os error 10061» SafeDrop пишет, что случилось и что сделать («Друг не принимает соединение: у него закрыт SafeDrop или порт закрыт брандмауэром», «Ключ друга сменился…», «Нет доступа к файлу…»). Исходный текст ошибки виден при наведении на сообщение.
- В карточке контакта видно, как он на связи — «через сервер» или «напрямую», а если не в сети — когда был и почему его, скорее всего, не видно.
- Голосовое в группу, где сейчас никого нет в сети, больше не теряется: оно сохраняется и уходит каждому участнику, когда тот появится. Раньше было «Нет получателей в сети» и «голосовое не доставлено». Заодно групповые сообщения досылаются каждому, кому они не дошли, а не только пока их не получил хотя бы один.
- Кнопка «Экран» в шапке чата во время звонка скрыта — в звонке она есть на панели звонка.
- После закрытия настроек все разделы сворачиваются.
- Ещё меньше лишних кнопок: убраны «Экран» в шапке чата (с ней можно было начать демонстрацию без звонка), «Ещё» на экране звонка вместе с её меню (там были дубли «Файлы» и «Громкости»), мут микрофона в карточке профиля внизу слева и переключатель «Сообщения | Экраны». Демонстрации — на экране звонка.
- Кнопка «Громкости» на экране звонка при повторном нажатии закрывает панель громкостей.
- Настройки открываются на весь экран, как в Discord: слева разделы (Пользователь, Связь, Приложение, Оформление), справа выбранный раздел крупно и по карточкам, поиск по настройкам — над разделами. «Внешний вид и темы» открывается в прежней боковой панели, чтобы фон и цвета было видно сразу; оттуда кнопка «← Все настройки». Закрыть — ✕ или Esc.
- Настройки разложены по смыслу: «Звонки» — только звонки (push-to-talk, история, STUN, камера); новый раздел «Звук» — микрофон, динамики, громкость, проверка, приглушение видео и шумоподавление; «Звуки и уведомления» — все мелодии и сигналы (сообщения, файлы, уведомления, гудок, рингтон, вход, выход и сброс звонка), каждый в своей карточке. Оформление экрана звонка переехало во «Внешний вид и темы». Полноэкранные настройки всегда тёмные — читаются при любой теме, а в боковой панели «Внешнего вида» теперь только внешний вид и темы.
- В профиле кнопки «Сменить аватарку» и «Сохранить и разослать» обычного размера, а не растянуты на всю ширину.
- Ошибка доступа к камере или микрофону больше не выдаётся за «Нет доступа к файлу».

## [0.3.46] — 2026-12-09

### Безопасность
- Android: другое приложение на телефоне больше не может принять входящий звонок за вас (и так подслушать разговор) или открыть SafeDrop поверх экрана блокировки. Раньше для этого хватало открыть окно SafeDrop с парой нужных пометок. Теперь звонок открывает окно только через закрытый вход, доступный одному уведомлению SafeDrop, а «Ответить» несёт одноразовый случайный ключ этого звонка: SafeDrop принимает звонок, только если ключ совпал. Для звонка, пришедшего сторожу, пока SafeDrop был закрыт, ключ лежит в закрытой папке приложения. Звонок, принятый заранее (нажали «Ответить», пока SafeDrop запускался), принимается только с верным ключом и не позже минуты. Старый ключ из недавних приложений не срабатывает.
- Android: «открыть полученный файл» отдаёт другим приложениям только файлы из «Загрузки/SafeDrop» (или LoadDrop) и выбранные в SafeDrop файлы для отправки, мелодии и фон. Раньше разрешалась вся папка приложения, а там ключ устройства, переписка и настройки. Папки, открытые для других приложений (`file_paths.xml`), сужены так же.
- Обновление «от друга» больше не может выполнить чужие команды. Имя присланного установщика попадало в скрипт установки, и имя с типографской кавычкой (’) выходило из строки PowerShell: достаточно было прислать настоящий подписанный установщик под таким именем и дождаться нажатия «Переустановить». Теперь запускается своя копия проверенных байтов под своим именем, а кавычки ‘ ’ ‚ ‛ экранируются везде, где SafeDrop пишет команды PowerShell.
- Установщик обновления принимается только от контакта и только один за раз, старые присланные установщики убираются из временной папки. Раньше любой в сети мог без спроса забивать диск «обновлениями» по 512 МБ.
- Принятые файлы получают отметку «скачано из интернета», как в браузере: Windows предупредит перед запуском присланной программы, Office откроет документ в защищённом режиме.
- Имена принятых файлов чистятся строже: управляющие и «переворачивающие» символы (`фото‮gpj.exe`), точки и пробелы в конце, имена устройств Windows (`CON`, `NUL`, `COM1`…). `desktop.ini` и ярлыки (`.lnk`, `.url`, `.scf`, `.library-ms`) сохраняются с `.txt` на конце: такие файлы с иконкой по сетевому пути заставляют Проводник отдать хэш пароля Windows, просто открыв папку.
- Папка для отправки упаковывается в ZIP самим SafeDrop, а не командой PowerShell: имя папки с кавычкой больше не превращается в команду, а `[` в именах не ломает упаковку.
- Сайт во встроенном браузере больше не получает микрофон без спроса. Раньше разрешение «микрофон — всегда» действовало для любого окна, в том числе для сайта, на который собеседник мог перевести совместный просмотр.
- Android: после «Ответить» на уведомлении, пока SafeDrop запускается, принимается именно этот звонок. Раньше страница получала только «ответить на ждущий звонок» и могла принять звонок другого контакта, пришедший в ту же минуту.
- Android: звонок на весь экран, пока SafeDrop закрыт, показывается только от своего контакта и с его именем из контактов. Раньше «звонок» мог прислать любой пользователь сервера, а имя в нём подставлял сервер. Повторные «звонки» больше не плодят по потоку на каждый, а слишком длинная строка от сервера не съедает память «сторожа».
- Группы: посторонний больше не может вписать себя в чужую группу. Раньше хватало знать ID группы и прислать в неё сообщение (или «вернуться» в неё самому) — после этого он получал историю группы и все новые сообщения. Теперь писать в группу и менять её состав может только тот, кто сейчас в ней состоит; прошлое участие прав не даёт, а пригласить можно только в новую для тебя группу.
- Сведения о группах (названия, аватарки, кто вышел и кто вернулся) больше не уходят каждому, кто прислал «привет»: контакт видит только группы, где он сам участник, и записи о себе.
- Синхронизация групп из сети ограничена по размеру, а пересылается только знакомым адресам и не больше 16 соединений сразу. Раньше один кадр со списком из тысяч адресов заставлял SafeDrop копировать его тысячи раз и открывать соединения куда угодно.
- Контакт не может вписать в твою историю переписки «твоё» сообщение через синхронизацию истории: свои сообщения из чужой копии возвращаются, только если чат у тебя пуст (после переустановки).
- Ответы собеседника читаются с ограничением размера: ответ на «привет» и ответ получателя файла больше не могут расти в памяти без конца. Для QUIC добавлен общий предел соединений и потоков (раньше каждый поток мог держать до 12 МБ, и потоков было не счесть).
- Окно «принять файл?» отвечает только за свой файл: ключ подтверждения создаёт получатель, а просроченное окно закрывается. Раньше отправитель мог через две минуты прислать другой файл с тем же номером, и «Принять» в старом окне разрешало его.
- Остановить показ экрана у зрителей может только тот, кто его ведёт: другой участник звонка больше не закрывает чужую демонстрацию.
- Присланный установщик без верной подписи сразу удаляется, а скрипт установки и копия установщика лежат в своей папке со случайным именем и убираются после установки.
- Сервер: один адрес больше не может занять все соединения сервера (не больше 256 одновременно), а пароль сервера нельзя перебирать без конца: после 10 неверных паролей за 10 минут адрес получает отказ сразу.
- Сервер: список пользователей рассылается не чаще раза в полсекунды и не копится в очередях медленных клиентов. Строка списка никогда не длиннее 64 КБ: раньше пользователь сервера, подключив пару сотен своих ключей, делал список слишком длинным, и приложения всех остальных отвергали его и переподключались без конца.
- Сервер, звонки (TURN): запросы без пароля ограничены по частоте (каждый такой запрос оставлял запись на час, и поток из интернета раздувал память и тормозил все звонки); разрешения и каналы — только к адресам самого сервера (раньше каждый новый чужой IP оставлял запись и таймер); пересылка — только на порты, где сейчас правда идёт звонок, а не на любую службу в диапазоне портов TURN.
- Через сервер: список пользователей сервера больше не добавляет в контакты сколько угодно записей (не больше 1024 автоматически).
- QUIC: пределы соединений и потоков теперь и на один адрес и на одно соединение, чтобы один посторонний не занимал общий предел.
- Исключённый из группы участник не возвращается в неё через свой второй адрес (LAN, Radmin или адрес на сервере): выход по любому адресу контакта отнимает права в группе. Приглашённый в группу сразу видит пригласившего участником, а повторное приглашение после выхода снова работает. Выход из группы доходит и до участников, которые были не в сети.
- Присланный установщик обновления принимается как обычный файл: если отправитель не отмечен доверенным, SafeDrop сначала спросит, принять ли его. Раньше любой, кто прислал «привет», мог без спроса закачивать подписанные установщики.
- Сервер: перебор пароля с IPv6 считается по сети /64, а не по адресу (у одного абонента их миллиарды); переполненная таблица попыток больше не отключает защиту. Список пользователей досылается только тем, у кого очередь была занята, — один медленный клиент не заставляет сервер заново строить списки для всех.
- Сервер, звонки (TURN): под ограничение частоты попадают все запросы, создающие состояние, а не только без подписи — поддельная подпись больше не обходит ограничение.
- QUIC: адрес отправителя проверяется до того, как его считать (повторная попытка без состояния), — подделанными адресами больше не занять ни пределы адреса, ни общий предел.
- Сервер, звонки (TURN): сервер сам проверяет подпись запросов — честные звонки с верным паролем TURN никогда не попадают под ограничение частоты, а поддельная подпись — попадает.
- Вернуть тебя в группу, из которой ты вышел, может только тот, кто сам в ней остался (не вышел и не исключён). Окно восстановления «своих» сообщений из истории контакта — 2 минуты и только для его чатов.
- Сервер, звонки (TURN): запросы с верной подписью идут по своему, более высокому лимиту на адрес, а просроченные данные TURN не считаются верными.
- Посторонний больше не может забивать диск и память записями о чужих группах: таких записей хранится не больше 512, без списков адресов и без аватарок. Найдено пентестом: один кадр «удалений групп» записывал 1,5 МБ, а всего можно было накопить тысячи записей с аватарками по 300 КБ.
- Посторонний не может создать у тебя сколько угодно групп приглашениями или сообщениями в новые группы: групп не больше 256, новых по приглашениям — не больше 4 за раз, в составе — не больше 256 адресов, у ID группы и названия — предел длины.
- Один посторонний не может занять предел групп: от недоверенного отправителя — не больше 16 групп, а доверенным контактам общий предел вдвое выше, так что группа от друга всё равно создастся.
- Android: ключ ответа принимается только для свежего звонка (не старше минуты); «отказ» на другом своём устройстве останавливает звонок и у сторожа; после выключения работы в фоне отложенный звонок уже не всплывает; список контактов сторож перечитывает, если попал на его запись. На Android 7–9 (нет TLS 1.3) сторож больше не пытается подключиться каждые несколько секунд и не тратит батарею.
- Настройки, контакты, группы, история звонков и передач записываются целиком или не записываются вовсе (сначала во временный файл, потом подмена). Раньше сбой питания или падение посреди записи оставляли обрезанный файл, и настройки или контакты молча сбрасывались.
- Картинки удалённых сообщений удаляются с диска вскоре после удаления (не чаще раза в 2 минуты), а не лежат до перезапуска. Раньше собеседник мог присылать и удалять сообщения с картинками, и папка media копила их без конца. Если какой-то файл чата не прочитался, картинки не трогаются.
- Сервер, звонки (TURN): у каждого пользователя сервера свои данные для входа в TURN, и один пользователь держит не больше 12 адресов TURN одновременно. Раньше данные были общие, и один человек мог занять весь диапазон портов, так что звонки не начинались ни у кого. Приложениям обновляться не нужно: они только передают полученные данные.
- Сервер, звонки (TURN): запрос с подписью, которую сервер не может проверить, отбрасывается сразу; кроме предела на пользователя — не больше 24 адресов TURN с одного IP (новые ключи не дают новой квоты).
- «Свои» сообщения из чужой копии истории возвращаются в пустой чат только в первые 30 минут после запуска с пустой историей (переустановка или «Сбросить всё») или от контакта, который был известен ещё до запуска. Новый собеседник на обжитом SafeDrop больше не может вписать «твои» слова в пустой чат с ним.

## [0.3.45] — 2026-11-28

### Исправлено
- Прямые соединения (P2P): галочки снова становятся двумя, а ответы доходят, когда у одного режим «через сервер», а у другого — прямые соединения. Раньше SafeDrop в режиме сервера принимал сообщение напрямую, но подтверждение и ответ напрямую не отправлял, и они терялись. Теперь тому, кто сам пришёл напрямую со своим ключом, отвечают тем же путём — только по зашифрованному каналу с проверкой ключа; на телефоне прямых соединений по-прежнему нет.
- Галочки «доставлено» не пропадают у контакта, который впервые появился через короткое «сердцебиение» профиля: подтверждение ему раньше не отправлялось вовсе.
- Контакт в P2P больше не мигает «в сети» / «не в сети»: одна неудачная короткая проба (450 мс) не гасит того, с кем только что был живой обмен. Если собеседник правда пропал, он гаснет примерно через минуту, а звонок с ним заканчивается как раньше.

## [0.3.44] — 2026-11-27

### Исправлено
- Групповой звонок: участники снова слышат и видят друг друга, а не только звонящего. Если друзья знали друг друга по разным адресам (один через Radmin, другой через сервер), запрос на соединение между ними молча отбрасывался. Теперь в приглашении у каждого участника есть и его адрес на сервере, и его узнают по любому.
- Групповой звонок сам чинит связь между участниками: если кто-то в звонке, а соединения с ним нет (запрос потерялся или устарел, пока звонок звенел дольше минуты), SafeDrop соединяется заново в течение нескольких секунд. Пока соединяется, у участника подписано «в звонке, соединяемся…». Если двое позвали друг друга одновременно, один уступает, и они больше не ждут друг друга вечно.

## [0.3.43] — 2026-11-24

### Добавлено
- Групповой звонок видно всей группе: в списке групп и в шапке чата — «идёт звонок» и сколько в нём людей, а кнопка звонка становится зелёной «Войти в звонок». Войти можно, даже если ты отклонил приглашение или уже вышел из звонка, — без нового звонка и без перезвона группе. Когда в группе начинают говорить без тебя, приходит уведомление. Нужна новая версия и у тех, кто в звонке.
- Свой звук уведомлений (Настройки → Звуки и уведомления): звучит, когда файл ждёт ответа и когда в группе идёт звонок.

### Исправлено
- В групповом звонке видно, кто правда зашёл: у каждого участника подписано «звоним…», «ещё не зашёл», «подключается…» или «нет связи», пока он не в звонке; не вошедшие — бледные. Раньше человек считался «в звонке» сразу после приглашения.
- Стандартные звуки сообщения, прихода файла и уведомления стали мягкими и приятными («динь-дон», перелив, колокольчик) вместо резкого писка.

## [0.3.42] — 2026-11-20

### Исправлено
- В групповом звонке друзья теперь слышат друг друга, даже если отвечают в разное время. Запрос на прямое соединение ждёт, пока участник примет приглашение и включится микрофон.

## [0.3.41] — 2026-11-20

Версия для Windows. Главное: один аккаунт на компьютере и телефоне (режим «через сервер»; версия для Android пока в тестовых сборках), вход телефона по коду или QR-коду, общая история между своими устройствами. Для игр: встроенный браузер после закрытия больше не работает в фоне, а история чатов хранится по частям — новое сообщение не переписывает 12 МБ истории целиком. Старая история переносится сама при первом запуске. Из 0.3.39 и 0.3.40 обновление приходит само.

### Добавлено
- Начало версии для Android (тестовые сборки APK, ещё не готова). Работает только через сервер SafeDrop: P2P, Radmin VPN, совместный просмотр и браузер на телефоне не нужны. Ядро на Rust то же, что на компьютере (протокол, ключи, чаты), поэтому телефон сразу совместим с Windows-версией.
- Интерфейс для телефона в духе Telegram: список чатов (контакты и группы вместе, сверху — со свежими сообщениями, с последним сообщением и временем), чат с «пузырями», меню действий снизу, настройки и профиль контакта отдельными экранами, кнопка «назад» телефона закрывает текущий экран. На компьютере интерфейс не меняется: телефонная раскладка (`mobile.css`, `mobile.js`) включается только на Android.
- Один аккаунт на компьютере и телефоне, как в Telegram (режим «через сервер»). На ПК: Настройки → Сервер → «Мои устройства» → «Подключить телефон» — появляется одноразовый код на 5 минут (и место под QR-код). На телефоне: на экране входа — адрес и пароль сервера и этот код, или в настройках — большая кнопка «Сканировать QR-код» первой строкой. После входа телефон — тот же аккаунт, что ПК: тот же код у друзей, тот же ник и аватар.
- Сообщения, файлы, голосовые и звонки от друзей приходят сразу на все свои устройства. Звонок звенит и на ПК, и на телефоне; ответили на одном — на другом он замолкает, отклонили — отклонён везде. Если на одном устройстве уже идёт звонок, второй звонок звенит на другом, а не сбрасывается.
- История чатов между своими устройствами общая: свои отправленные сообщения, правки, удаления, реакции, прочитанное, группы и профиль сразу появляются на другом устройстве. Устройство, которое было выключено, при включении догоняет всё, что пропустило (сообщения, удаления, недостающие голосовые и видео из чатов). Чаты с друзьями, записанными на ПК по адресам Radmin/LAN, сводятся с теми же чатами на телефоне. Чаты LAN/Radmin без сервера остаются только на компьютере.
- Экран входа на телефоне: адрес и пароль сервера и кнопка «Нет ПК версии — новый аккаунт» — телефон получает свой ключ, сервер выдаёт ему код, и друзья видят его как новый контакт.
- На Android полученные файлы сохраняются в «Загрузки/SafeDrop» и открываются нажатием на передачу; файлы для отправки, картинки, мелодии и фон выбираются системным окном выбора файлов. Уведомления — системные уведомления Android. Иконки телефонного интерфейса и значок уведомления — пока затычки (`src/icons/m/*.svg`, `ic_notification.xml`).
- Android: кнопка «Перевернуть камеру» на экране звонка — фронтальная ↔ основная, без разрыва звонка.
- Android: демонстрация экрана с телефона — кнопка «Экран» на экране звонка. Android спрашивает разрешение, пока идёт показ, висит уведомление «SafeDrop показывает экран» с кнопкой «Остановить». Показ идёт и когда SafeDrop свёрнут (можно показывать другие приложения), без звука, до 12 кадров в секунду. На компьютере это обычная демонстрация.
- Android: скрепка в чате спрашивает «Фото или видео» (галерея телефона) или «Файл».
- Android: полоска звонка как в Telegram — зелёная, в одну строку: имя, время, микрофон и «Завершить»; нажатие на неё возвращает на экран звонка. Плитки участников в чате больше не занимают пол-экрана — они на экране звонка.
- Android: голосовые как в Telegram — держишь микрофон, идёт запись, отпустил — отправилось. Пока держишь: влево — отмена, вверх — запись закрепляется, дальше «Отправить» или «Отмена». Микрофон справа и меняется на «Отправить», когда в поле есть текст.
- Ядро SafeDrop теперь собирается как библиотека (`lib.rs`), а `main.rs` только запускает его — так одна и та же сборка работает на Windows и на Android. Для Windows ничего не меняется.
- Служебные файлы сборки Android (кэш Kotlin) не попадают в репозиторий.
- На ПК в «Подключить телефон» рядом с кодом показывается QR-код — телефон сканирует его в настройках («Сканировать QR-код»).
- Android: кнопка «Сканировать QR-код» есть и на экране первого запуска — после установки можно сразу войти в аккаунт компьютера по его QR-коду, без ввода адреса, пароля и кода.
- Android: звонки и сообщения приходят, даже когда приложение закрыто, свёрнуто или телефон заблокирован. После входа SafeDrop остаётся на связи в фоне (уведомление «SafeDrop на связи», в нём кнопка «Выключить»): закрытое окно больше не завершает приложение, а при открытии создаётся заново. Входящий звонок, пока окна не видно, — уведомление на весь экран со звонком и вибрацией, кнопки «Ответить» и «Отклонить», поверх экрана блокировки; если звонящий сбросил — «Пропущенный звонок». В настройках телефона — «Звонки, когда приложение закрыто»: кнопка, чтобы Android не ограничивал SafeDrop по батарее, и подсказка для Xiaomi (автозапуск).
- Android: звонок приходит, даже если SafeDrop смахнули из недавних (Xiaomi при этом закрывает приложение целиком). Как пуш у Telegram, только без Google: служба «SafeDrop на связи» работает в своём процессе, который смахивание не трогает, и держит с сервером лёгкое соединение — «сторожа». Звонящий сообщает серверу «звоню», сторож показывает звонок на весь экран; «Ответить» запускает SafeDrop, и звонящий сам досылает ему приглашение, «Отклонить» сбрасывает звонок через сервер, а если звонящий передумал — «Пропущенный звонок». Нужны новый сервер и новая версия у звонящего. Сообщения, пришедшие, пока SafeDrop был закрыт, подтягиваются при открытии с компьютера.

### Безопасность
- Вход по коду не даёт ключ аккаунта никому, кроме устройства, где введён верный код. Серверу известны только первые 4 цифры (по ним он сводит устройства); остальные 6 устройства проверяют сами (SPAKE2), а подтверждения привязаны к ключам обоих концов зашифрованного канала. Даже подменивший сервер получает одну попытку угадать 6 цифр — и код сгорает. Ключ телефон принимает, только если он подходит к сертификату и отпечаток совпадает с ID компьютера.
- Каналы между своими устройствами — тот же TLS через сервер, и ответить обязан свой же ключ; запомненные ключи друзей при этом не трогаются. Сервер пускает к чужому аккаунту только каналы обычных видов, а канал входа по коду — только к тому, кто ждёт этот код, один раз.
- Телефон, вошедший по коду, при «Выйти» стирает ключ аккаунта и переписку (на компьютере всё остаётся). Очистка или выход на одном устройстве не стирает историю на другом.

### Исправлено
- Встроенный браузер больше не работает в фоне после закрытия: пока окно закрыто, три его фоновых цикла (слежение за адресом, за видео и за «Листать вместе») полностью останавливаются и не отнимают процессор у игр. При следующем открытии они запускаются заново, ровно по одному, а свёрнутое окно по-прежнему работает как раньше.
- История чатов хранится по частям: каждый чат — отдельным файлом в папке `chats`, а картинки — отдельными файлами в папке `media` (каждая записывается один раз). Новое сообщение больше не переписывает всю историю целиком, поэтому Защитник Windows не проверяет по 12 МБ при каждом сообщении и игры не подтормаживают. Старая история переносится сама при первом запуске, прежний `chats.json` остаётся рядом как `chats.json.old`; «Сбросить всё» чистит и новые папки.
- Android: приложение закрывалось сразу при запуске. В настройках для Android был раздел `plugins.notification` (значок уведомления), а плагин уведомлений настроек не принимает — Tauri не запускался. Значок теперь задаётся в самом уведомлении.
- Android: фон окна (картинка, видео, цвет) перекрывали непрозрачные экраны. Теперь экраны полупрозрачные, как панели на компьютере («Плотность» в теме), и фон виден.
- Android: пузыри сообщений берут цвета из темы («Цвет своих / чужих сообщений»). Если цвет прозрачный, как по умолчанию на компьютере, остаётся цвет пузыря по умолчанию.
- Android: картинка без подписи показывается как в Telegram — без цветной рамки пузыря вокруг, со скруглёнными углами.
- Android: подпись группы в шапке чата («участники · в сети») больше не разваливается на три строки.
- Android: цвета в настройках не выбирались — WebView на Android не открывает окно выбора цвета. Теперь по нажатию на цвет открывается своя палитра: готовые цвета, оттенок / насыщенность / яркость и код цвета.
- Android: в «Внешний вид и темы» показаны только настройки, которые действуют в выбранном режиме: «Цвет 1 / 2» и «Направление» — только в режиме «Градиент» (раньше они были видны, но не нажимались).
- Длительность голосовых и полоса прослушивания врали: полоса шла медленно и в конце прыгала до упора. Плеер брал длительность из заголовка записи, а на Android она там неверная или её нет. Теперь главная — длительность самого звука (так исправились и старые голосовые), а новые записи получают в заголовок настоящую длительность — её видят и ПК, и телефон.
- Android: «Перевернуть камеру» всё равно оставляла фронтальную. Телефон не открывает две камеры сразу, а SafeDrop открывал новую, не отпустив старую, — и запасной вариант брал камеру по умолчанию. Теперь текущая камера сначала отпускается, а нужная выбирается по стороне (фронтальная / основная).
- Android: свёрнутый звонок не открывался нажатием на полоску звонка — только маленькой кнопкой.
- Android: голосовые обрывались и звучали плохо — мешали шумо- и эхоподавление движка браузера. Голосовые на телефоне пишутся без них (только автоусиление громкости) и с битрейтом 64 кбит/с.
- Android: вокруг голосовых и аудио в чате больше нет рамки и подложки — плеер прямо в пузыре, как в Telegram.
- Автопроверка на GitHub (сборка под Windows) падала на одном тесте синхронизации: тест ждал путь к файлу с «/», а Windows пишет «\\». В самом приложении ошибки не было — исправлен тест.
- Android: входящий звонок на телефоне приходил без звука — даже при открытом приложении (видна была только запись в истории). Звук звонка давала сама страница, а на Android это ненадёжно. Теперь звонит сам Android, как у Telegram: мелодия вызова телефона и вибрация, с учётом режимов «Без звука» и «Вибрация»; замолкает, когда ответили, отклонили, звонящий сбросил или ответили на другом своём устройстве, и не дольше чем через минуту. Уведомление звонка теперь беззвучное (звук — от звонка), так что Xiaomi его больше не глушит.
- Android: убраны тёмные полосы под строкой состояния и над кнопками навигации. Приложение теперь на весь экран, как Telegram: строка состояния и кнопки прозрачные, шапка чата уходит под строку состояния, поле ввода — под кнопки, а клавиатура по-прежнему не закрывает поле ввода.

## [0.3.40] — 2026-11-15

Версия для Windows. Главное — SafeDrop больше не вызывает фризы в играх. Причина была в сети: каждые 30 секунд он заново обходил тысячи адресов Radmin VPN и локальной сети, и это нагружало весь компьютер даже со свёрнутым окном. Теперь полный обход редкий и откладывается на время игры, а интерфейс не работает впустую, когда окно не видно. С 0.3.39 обновление приходит само — зелёной кнопкой рядом с микрофоном.

### Исправлено
- Фризы в играх, пока запущен SafeDrop. Каждые 30 секунд SafeDrop заново обходил всю сеть: несколько тысяч попыток соединения в минуту к пустым адресам Radmin VPN и локальной сети (на тестовом ПК — около 3000 в минуту, почти все неудачные). Это нагружало сетевой стек Windows, драйвер VPN и антивирус всего компьютера, даже когда окно свёрнуто. Теперь сеть целиком обходится при запуске, при смене сети, по кнопке «Скан» и раз в 10 минут, а во время полноэкранной игры полный обход откладывается. Каждые 30 секунд проверяются только адреса известных контактов, так что «в сети / не в сети» обновляется так же быстро. Новые компьютеры с SafeDrop по-прежнему находятся сразу: при запуске они сами обходят сеть и представляются.
- Полный обход сети идёт мягче: 64 проверки одновременно вместо 128.
- Список контактов (`peers.json`) больше не пишется на диск под замком контактов и не останавливает сетевые задачи до полусекунды. Пачка изменений превращается в одну фоновую запись, а неизменившийся файл не переписывается.
- Отметка профиля раз в 15 секунд уходит только тем, кто в сети, — без попыток соединиться с выключенными компьютерами.
- Пока окно свёрнуто или спрятано в трей, интерфейс не перерисовывается: сообщения, контакты, передачи и звонки работают как обычно, а экран догоняет всё разом, когда окно снова откроют. Бесконечные анимации (пульс, «LIVE», значок обновления) в это время стоят на паузе; зелёный значок обновления пульсирует несколько раз, а не всё время.
- Во время игры во весь экран (в том числе «в окне без рамки», как Dota 2 по умолчанию), если SafeDrop не в фокусе, видеофон и анимации встают на паузу и не отнимают видеокарту у игры. Сообщения при этом показываются сразу — окно может быть на втором мониторе.
- Длинные чаты открываются быстро. Сначала показываются последние 300 сообщений, более старые — кнопкой «Показать раньше» вверху, без скачка прокрутки. Поиск, переход к цитате и к закреплённому сами подгружают нужное место. Раньше при открытии чата на тысячи сообщений интерфейс подвисал: построение списка росло квадратично.
- Список контактов, групп, карточка контакта, закреплённое и передачи больше не пересоздаются каждые 1,5–10 секунд, если ничего не изменилось; меняется только то, что реально изменилось, аватарки и плееры голосовых не пересоздаются. Пачка событий о контактах превращается в одну перерисовку.

## [0.3.39] — 2026-11-14

Версия для Windows. Главное — обновления сами: SafeDrop раз в минуту проверяет GitHub и, если вышла новая версия, показывает зелёную кнопку рядом с микрофоном; по нажатию скачивает, проверяет подпись и обновляется. На 0.3.39 нужно обновиться обычным способом, дальше — сам. Ещё: видео на фоне окна, копирование чужих сообщений, голосовые для тех, кто не в сети, и починенная галочка меню Windows 11.

### Добавлено
- Обновления с GitHub. В «Обновления и о программе» появилась галочка «Искать обновления» (включена сразу): раз в минуту SafeDrop смотрит, вышла ли новая версия на GitHub. Если вышла — внизу слева рядом с микрофоном появляется зелёная кнопка со стрелкой. Нажимаешь, SafeDrop спрашивает «Обновить?», скачивает установщик, проверяет подпись SafeDrop (как у обновлений, присланных другом) и обновляется сам. Установщик без верной подписи или с другой версией в подписи не ставится. Работает с этой версии: на неё саму нужно обновиться обычным способом.
- Видео на фоне окна. В «Внешний вид и темы» → «Фон окна» режим «Картинка / видео»: можно выбрать mp4, webm, mov, m4v или mkv. Видео идёт без звука по кругу и встаёт на паузу, пока окно свёрнуто или спрятано в трей, — тогда оно не грузит процессор и видеокарту.

### Исправлено
- Чужие сообщения можно копировать: «Копировать текст» в меню по правой кнопке был только у своих. Если выделить часть сообщения, пункт называется «Копировать выделенное» и копирует только её.
- Голосовое другу, который не в сети, больше не теряется с ошибкой «контакт сейчас не подключён к серверу». Оно сохраняется в чате как отправленное и уходит само, когда друг появится, — как обычные сообщения.
- Галочка «Сразу в основном меню Windows 11» падала с «Недопустимый URI: Невозможно выполнить разбор имени хоста». Путь к папке программы передавался в «длинном» виде `\\?\C:\…`, который Windows принимала за сетевой адрес.

## [0.3.38] — 2026-11-13

Версия для Windows. Контакты в сети теперь всегда сверху списка, а «Внешний вид и темы» разложен по понятным группам: у фона окна, панелей, кнопок, сообщений и полей ввода свои настройки цвета. Сохранённые темы выглядят как раньше.

### Исправлено
- Контакты в сети теперь всегда сверху. Внутри каждой группы сначала идут контакты со звёздочкой, затем — по имени; порядок одинаковый после обновления по таймеру и при входе или выходе друга из сети. Поиск и выбранный контакт сохраняются.
- «Внешний вид и темы» разложен на сворачиваемые группы: фон окна, панели, текст, кнопки, акцент, сообщения, поля ввода и свой CSS. Фон и панели теперь имеют независимые цвета, градиент фона можно редактировать, а у активных кнопок есть выбор цвета или градиента и свой цвет текста. Добавлены цвет и плотность рамок, своих и чужих сообщений, полей ввода; прозрачность обычных кнопок больше не теряется при изменении другой настройки, а скругление можно поставить в 0. Поиск раскрывает нужную группу. Старые темы сохраняют прежний вид; новые настройки входят в экспорт, импорт и сброс темы.

## [0.3.37] — 2026-11-13

Версия для Windows. Друг с несколькими адресами (Radmin, LAN, через сервер) теперь один контакт с одним чатом. В режиме сервера показывается честный пинг до собеседника. Своя демонстрация экрана видна в звонке рядом с людьми. В темах появился ползунок «Прозрачность границ», а «Плотность» опускается до 0. Для честного пинга нужен обновлённый SafeDrop Server.

### Добавлено
- Один компьютер — один контакт. Раньше друг с адресами в LAN, Radmin, другом VPN и через сервер превращался в несколько контактов со своими чатами. Теперь SafeDrop узнаёт компьютер по ключу устройства (его подделать нельзя, он проверяется при шифровании) и собирает все адреса в один контакт с одним чатом. Уже накопленные дубли склеиваются при запуске: сообщения сливаются по времени, звёздочка и своё имя контакта сохраняются, история звонков и закреплённые сообщения переходят к контакту, а прежние файлы остаются копиями `*.before-merge.json`. Сообщения, файлы и звонки идут по тому адресу, который сейчас отвечает быстрее, а в карточке контакта видны все его адреса. Адрес считается контактом, только если устройство на нём само предъявило тот же ключ: старый адрес без ключа не получает доверие контакта (автоприём файлов), и соединение с ним не обходит проверку ключа.
- «Внешний вид и темы» → «Прозрачность границ»: промежутки между панелями и по краям окна теперь можно залить цветом фона. 100% — как раньше, сквозь них виден фон; меньше — они плотнее, а сами панели остаются такими же, как задано «Плотностью». «Плотность» теперь можно опустить до 0; меню, уведомления и окна при этом остаются читаемыми.

### Исправлено
- В режиме «через сервер» пинг у всех контактов был одинаковым и часто «1 мс»: показывался пинг до сервера, да ещё и с заглушкой, пока не прошёл первый замер через 20 секунд. Теперь это настоящий пинг до собеседника через сервер (свой до сервера плюс его) и замеряется сразу при подключении. Для этого нужен обновлённый SafeDrop Server: он раздаёт пинги участников; со старым сервером показывается свой пинг до сервера.
- Своя демонстрация экрана не появлялась в звонке рядом с людьми, только во вкладке «Экраны». Теперь плитка «мой экран» видна сразу, а у того, кто показывает экран, на плитке написано «показывает экран».

## [0.3.36] — 2026-11-12

Версия для Windows. Главное — режим «через сервер»: SafeDrop может работать без Radmin VPN, через свой SafeDrop Server с белым IP. Проверен через интернет: сообщения, файлы и звонок. Ещё в версии: видео в чате и «Отправить в SafeDrop» в основном меню Проводника Windows 11. Linux-версия больше не выпускается.

### Удалено
- Linux-версия больше не развивается и убрана из репозитория: Electron-оболочка, пакеты Arch, AppImage, WebKit с WebRTC и скрипты сборки для Linux. Всё сделанное сохранено в ветке `linux-archive`, а Linux-файлы из прошлых выпусков — в локальном архиве. В выпусках на GitHub остались только установщики Windows. Windows-версия от этого не меняется.

### Добавлено
- Режим «через сервер». Теперь у SafeDrop два режима: как раньше, напрямую (LAN, Radmin VPN), и через свой сервер с белым IP — тогда Radmin не нужен. Режим, адрес и пароль сервера выбираются в новом разделе настроек «Сервер»; там же видно, подключён ли SafeDrop и кто ещё на сервере. Все, кто на сервере, сами появляются в контактах; через сервер ходят сообщения, файлы (с докачкой), группы, звонки и демонстрации экрана. Режимы не смешиваются: в режиме сервера прямые соединения не используются. Шифрование остаётся сквозным: сервер только пересылает данные, а устройства, как и напрямую, проверяют ключи друг друга — сервер не может ни прочитать переписку, ни подменить собеседника. Ключ самого сервера запоминается при первом подключении; если сервер покажет другой ключ, SafeDrop не подключится, пока его не подтвердить. Неверный пароль SafeDrop показывает и не повторяет попытки вслепую. В верхней панели вместо «P2P» в этом режиме написано «Сервер».
- SafeDrop Server — сам сервер для Linux (папка `server/`): один файл без зависимостей, служба systemd с отдельным пользователем без прав и скрипт установки `install.sh`, который сам придумывает пароль и открывает порты. Звонки идут через встроенный TURN; пересылать пакеты он умеет только между своими же адресами, поэтому чужие сети и службы самого сервера через него недоступны. Как поставить — `docs/server.md`.
- Проверочный экземпляр: с переменной окружения `SAFEDROP_DATA_DIR` SafeDrop запускается рядом с обычным, со своей папкой данных и папкой приёма файлов, и не трогает ярлык «Пуск», меню Проводника и автозапуск основной установки. Так режим сервера проверяется на одном ПК.
- Windows 11: «Отправить в SafeDrop» можно поставить прямо в основное меню Проводника — без «Показать дополнительные параметры». Основное меню Windows 11 принимает только расширения из пакетов, поэтому SafeDrop регистрирует маленький пакет без своих файлов (только манифест, расширение берётся из папки программы). В «Настройки» → «Система» появилась галочка «Сразу в основном меню Windows 11»: она один раз просит разрешение администратора. После обновлений SafeDrop сам подкладывает расширение новой версии, повторно разрешение не нужно. Пункт убирается той же галочкой, выключением меню проводника, «Сбросить всё» и при удалении программы.
- Отладка звонков: если запустить SafeDrop с переменной окружения `SAFEDROP_RTC_DEBUG=1`, он раз в несколько секунд пишет сводку WebRTC (кодеки, переданные байты и кадры, состояние соединения) в `rtc-debug.log` в папке программы. Без переменной ничего не пишется; «Сбросить всё» удаляет и этот файл.
- Видео в чате. Видеофайл (mp4, webm, mov, mkv, m4v), брошенный на чат или выбранный скрепкой, теперь приходит сообщением с проигрывателем — смотреть можно прямо в переписке, с перемоткой и на весь экран. Файл идёт обычной передачей, как аудио в чате; пока он не дошёл, вместо видео написано, что оно ещё не загрузилось, и есть кнопка «Повторить». Скрепка в чате так же отправляет в переписку аудио и картинки, остальные файлы — как раньше. Большие видео не копируются лишний раз: на том же диске SafeDrop берёт их без копии. У собеседников на старых версиях такое видео покажется аудиоплеером.

### Исправлено
- SafeDrop Server: инструкция и `install.sh` требовали открыть для звонков ещё и UDP-порты 49160–49400. Они не нужны: сервер пересылает звук и видео между ними внутри себя, а приложения шлют всё только на порт TURN. Теперь снаружи нужны только TCP 47840 и UDP 3478, а на хостинге с парой портов хватит одного номера на оба (`--listen 0.0.0.0:N --turn-port N`). Так сервер проверен через интернет: сообщения, файлы и звонок.
- Кандидаты соединения звонка (ICE), пришедшие, пока звонок ещё звенел или раньше самого приглашения, выбрасывались. Напрямую это было незаметно — соединение всё равно находилось, — а через сервер звонок и демонстрация экрана не соединились бы. Теперь такие кандидаты ждут до минуты и используются, когда звонок принят.
- «Отправить в SafeDrop» в меню Проводника ничего не делал: контакты в подменю были, но клик по ним не отправлял файл. Расширение меню лежит в подпапке `shell` и запускало несуществующий `shell\safedrop.exe`. Теперь оно находит программу папкой выше. Чтобы новое расширение подхватилось после обновления, Проводник нужно перезапустить (или перезайти в Windows).
- При просмотре демонстрации экрана иногда всплывало «Не удалось воспроизвести: AbortError: The play() request was interrupted by a call to pause()». Это безвредная ошибка — воспроизведение просто перезапустилось, — теперь она не показывается, а поток не переподключается к видео, если он уже на нём.
- Настройка «Сворачивать в трей» ни на что не влияла: крестик всегда прятал окно в трей. Теперь, если её выключить, крестик закрывает SafeDrop.
- Журнал SafeDrop засыпало сообщениями «соединение без шифрования от контакта с запомненным ключом отклонено»: так записывалась каждая проверка «в сети ли контакт» — она только подключается и сразу отключается. Теперь такие проверки не считаются соединением и в журнал не пишутся.
- Одновременный приём файлов с одинаковым именем сохраняет каждый под своим именем и больше не перезаписывает существующий файл.
- Полный сброс удаляет все локальные настройки интерфейса SafeDrop. На Linux он также очищает собственную папку кэша SafeDrop.
- Окно SafeDrop (1120×720) не помещалось на маленьком экране — ноутбук 1366×768, виртуальная машина 1024×768: правая часть с кнопками уезжала за край. Теперь при запуске такое окно разворачивается на весь экран.
- Windows: окно выбора файла открывалось на другом мониторе или пряталось под окнами. Теперь оно открывается поверх окна SafeDrop.
- Окно «Ключ контакта изменился» появлялось снова и снова, если адрес контакта на самом деле вёл на этот же ПК. Так бывает с виртуальной машиной в VirtualBox (сеть NAT): она подключается к ПК с адреса 127.0.0.1, а SafeDrop, отвечая ей на 127.0.0.1, попадал сам в себя. Два разных ключа — машины и свой — по очереди «сменяли» друг друга, и принять новый ключ было бесполезно. Теперь свой же ключ SafeDrop узнаёт: такие соединения молча отклоняются, а сам ключ не запоминается. Если его уже успели принять, он убирается при запуске.

## [0.3.35] — 2026-11-05

Основная версия (Latest) для Windows и Linux. Исправление AppImage проверено в WSL на PipeWire с тестовым микрофоном; с настоящим микрофоном и камерой — ещё нет.

### Исправлено
- Linux, AppImage: SafeDrop не видел ни микрофона, ни динамиков, ни веб-камеры, хотя в системе всё работало. Загрузчик AppImage подменял папку плагинов GStreamer на папку внутри образа, а там их нет: WebKit оставался без единого плагина, без PipeWire, PulseAudio и камеры. Теперь в AppImage SafeDrop сам возвращает системные плагины и держит свой кэш плагинов (`~/.cache/safedrop`), не трогая общий системный. Пакет для Arch этой ошибки не имел.

## [0.3.34] — 2026-11-05

Основная версия (Latest) для Windows и Linux. Микрофон через PipeWire проверен на живом PipeWire в WSL, с настоящим микрофоном — ещё нет.

### Добавлено
- Linux: SafeDrop определяет, кто управляет звуком — PipeWire или PulseAudio, — и видит ли его GStreamer. В «Звонки и звук» → «Звук» показана звуковая система. Если звуком управляет PipeWire, а плагина GStreamer для него нет (Arch: `gst-plugin-pipewire`, Ubuntu: `gstreamer1.0-pipewire`), там же есть команда установки и кнопка «Установить»: пароль спросит сама система. В пакетах Arch плагин добавлен в необязательные зависимости.

### Исправлено
- Linux: микрофон не работал с PipeWire. В списке не было ни одного микрофона, а звонок и «Запросить доступ» давали «Микрофон: Invalid constraint» или «Микрофон заблокирован». Причина — нет плагина GStreamer для PipeWire: через него WebKit ищет микрофоны. Теперь вместо непонятной ошибки SafeDrop объясняет, в чём дело, и предлагает поставить плагин. Если микрофона действительно нет, пишет «Микрофон не найден».
- Одинаковые всплывающие сообщения больше не складываются стопкой: повтор продлевает уже показанное. Раньше каждая попытка звонка без микрофона добавляла ещё одну ошибку, и они заполняли пол-экрана.
- Linux: выпадающие списки в настройках были белыми, и текст на них не читался. Теперь они в цветах темы SafeDrop.

## [0.3.33] — 2026-11-05

Основная версия (Latest) для Windows и Linux. Отправка картинок между двумя ПК ещё не проверялась.

### Добавлено
- Сборка 0.3.33 для Linux: пакет Arch из исходников (`packaging/arch/safedrop` теперь собирает тег `v0.3.33`) и AppImage, в который встроен WebKit с WebRTC. Пакет `webkit2gtk-4.1-webrtc` остался тем же, 2.54.2-1.

### Исправлено
- Скриншоты и другие картинки в чате не доходили до собеседника, хотя текст доходил. С 0.3.31 соединения шифруются с ключами обеих сторон, и после рукопожатия собеседник присылал служебные данные (TLS session tickets), которые отправитель не читал. Закрытие соединения с непрочитанными данными Windows делает обрывом, и всё, что ещё не успело уйти, терялось: короткий текст успевал, а картинка в сотни КБ по Radmin — нет. Теперь отправитель ждёт, пока собеседник дочитает, а сам SafeDrop эти служебные данные больше не присылает, так что картинки от друзей на 0.3.31–0.3.32 тоже доходят. То же касалось хвоста файлов, отправленных без подтверждения (например, обновления).

## [0.3.32] — 2026-11-04

Не проверено между двумя ПК. Первая версия со встроенной в установщик подписью.

### Добавлено
- Три вида аудиоплеера на выбор в настройках чата: «Волна» (по умолчанию), «Компактный» и «Системный». Голосовые, аудиофайлы и предпрослушивание перед отправкой оформлены в цветах темы; кнопка «Отменить» тоже. Короткие голосовые получают волну по мере просмотра, одновременно играет только одна запись, а новые сообщения и реакции не сбрасывают прослушивание.
- Подпись обновления теперь внутри установщика: делиться и выкладывать нужно один `.exe`, без файла `.sig` рядом. Установщики 0.3.31 с отдельным `.sig` по-прежнему принимаются. Другу на 0.3.31 SafeDrop отправляет установщик в прежнем виде, с подписью отдельно, так что обновление примут и они.

### Исправлено
- При звонке появлялось «RNNoise не загрузился — включён встроенный шумодав WebRTC»: файл шумодава `rnnoise.mjs` не попадал в репозиторий (его скрывало правило для проверочных копий `*.mjs`), и в сборке 0.3.31 его не было. Теперь он на месте, RNNoise снова работает.
- Обновление от друга запускало установщик с ключами, которых NSIS не знает (`/SILENT /DIR=`), поэтому вместо тихой установки открывался обычный мастер. Теперь установка идёт с полосой прогресса и без лишних вопросов, ярлыки не трогаются, а SafeDrop перезапускается сам.

## [0.3.31-untested] — 2026-11-04

Не проверено между двумя ПК (pre-release). Сделано вместе с Codex: функции — Codex, ключи и подпись обновлений — Claude, ревью — друг за другом.

### Добавлено
- Голосовые сообщения с записью, предпрослушиванием, отменой и ограничением в две минуты.
- Пересылка текста и вложений контакту или группе с подписью автора.
- Отметки «Прочитано» в личных чатах и настройка отправки квитанций.
- Настройка STUN-сервера для звонков; по умолчанию выключена.
- Проверки Rust и синтаксиса JavaScript в GitHub Actions для Windows и Ubuntu.
- История звонков в «Звонки и звук»: входящие, исходящие, пропущенные и без ответа, 1:1 и групповые, с длительностью разговора (без гудков). Хранится только у вас, до 300 записей; «Сбросить всё» её удаляет.
- Закреплённые сообщения: «Закрепить» в меню сообщения, до 5 на чат, полоска над чатом с переходом к сообщению. Видны только у вас.
- Push-to-talk: в «Звонки и звук» можно включить разговор по удержанию клавиши (по умолчанию пробел). Микрофон заглушён, пока клавиша не нажата и когда окно теряет фокус.
- `AGENTS.md` — правила проекта для ИИ-помощников (Codex и др.): CHANGELOG, версии, UTF-8, проверки, что нельзя ослаблять в безопасности.

### Безопасность
- **Ключи устройств.** У каждого ПК свой постоянный ключ (тот же сертификат, что и раньше); теперь обе стороны соединения его предъявляют, и подпись рукопожатия проверяется. Раньше сертификат принимался любой и без проверки подписи — шифрование защищало только от подслушивания, а не от подмены собеседника.
- Ключ контакта запоминается при первом защищённом соединении. Дальше с этим контактом — только шифрование и только с тем же ключом: молчаливого отката на открытый текст больше нет ни при исходящих, ни при входящих соединениях (раньше хватало назваться старой версией или сорвать рукопожатие). То же для QUIC.
- Если контакт пришёл с другим ключом, соединения отклоняются и SafeDrop спрашивает, доверять ли новому ключу (нормально после переустановки друга, подозрительно без неё). В вопросе виден код нового ключа, и принимается именно он: если за это время пришёл ещё один, SafeDrop спросит заново. Новый ключ заменяет старый только у этого контакта.
- В карточке контакта — код безопасности из 12 цифр: у вас и у друга он одинаковый, сверьте голосом.
- Контакты на 0.3.26–0.3.30, которые ещё не умеют предъявлять свой ключ, продолжают работать по шифрованному соединению, пока ни разу его не показали; открытый текст от контакта с запомненным ключом не принимается никогда.
- **Обновления только с подписью.** Раньше любой контакт мог прислать любой `.exe` «обновлением», и после «Да» он молча ставился. Теперь `build-release.bat` подписывает установщик ключом SafeDrop, подпись едет вместе с файлом, и без верной подписи окна обновления нет — обойти кнопкой нельзя. Версия берётся из подписи, а не из того, что написал отправитель; откат на старую версию не ставится. Подпись проверяется ещё раз прямо перед запуском установщика.
- Предлагать друзьям «своё обновление» SafeDrop теперь может только подписанным установщиком.
- Править сообщение в группе может только тот, кто его прислал: автор определяется по адресу, с которого пришло сообщение (у контакта с запомненным ключом он подтверждён ключом), а не по нику — одинаковые ники больше не позволяют править чужое. Для старых сообщений и восстановленных из истории остаётся проверка по нику.

### Исправлено
- Голосовые сообщения и пересланное аудио доходят до получателя: сам файл теперь отправляется вместе с сообщением (раньше уходило только имя файла), под уникальным именем (раньше при совпадении имён у получателя играл его старый файл) и досылается вместе с сообщением, когда собеседник появляется в сети. Если файл всё же не дошёл, вместо пустого плеера написано «аудиофайл не получен». При досылке файл не уходит дважды, а без файла сообщение не досылается; копии для отправки, которые никому не ушли, удаляются.
- Голосовое уходит тому, кому его начали отправлять, даже если во время передачи переключиться на другой чат; ответ (цитата) и картинки при этом не теряются, а набранный за это время текст не стирается.
- Голосовое нельзя отправить дважды двойным нажатием, а запись нельзя запустить дважды двойным кликом (раньше второй микрофон оставался включённым). Закрытие окна останавливает запись (она остаётся неотправленной), выход из программы её отменяет.
- «Прочитано» отмечает все дошедшие сообщения до прочитанного, а не только последнее (недоставленные прочитанными не становятся); подсказка у галочек обновляется сразу.
- Включение push-to-talk снимает обычный мут — иначе говорить было нельзя совсем.
- Групповой звонок без ответа записывается в историю как «без ответа», а длительность считается с момента, когда кто-то подключился.
- Длинное название группы из сети больше не может уронить SafeDrop при записи в историю звонков.
- Закреплённые сообщения показывают текст после правки и исчезают, если сообщение удалено.
- Число одновременных входящих соединений ограничено (128 для сообщений и звонков, 32 для файлов): зависшие или зацикленные клиенты больше не могут занять всю память. Лишние соединения закрываются сразу.

## [0.3.30-linux] — 2026-11-04

Сборка 0.3.30 для Linux (ветка `linux`), для Windows ничего не меняется.

Пакет `safedrop 0.3.30-2` (4 ноября) — та же версия с исправлениями камеры и микрофона; отчёт: `docs/linux-check-2026-11-04.md`.

### Добавлено
- Сборка под Linux (ветка `linux`): `build-linux.sh` собирает `.deb` и AppImage, а `packaging/arch/PKGBUILD` делает из `.deb` пакет для Arch (`makepkg -si`).
- Автозапуск на Linux через `~/.config/autostart/safedrop.desktop`, отправка папок через `zip`, мигание окна через оконный менеджер.
- Звонки на Linux: SafeDrop включает WebRTC в WebKitGTK и сам разрешает своему окну камеру и показ экрана. Системный WebKit в Arch и Ubuntu собран без WebRTC, поэтому добавлен `packaging/arch/webkit2gtk-4.1-webrtc/PKGBUILD` — тот же WebKit 2.54.2 с WebRTC (около часа сборки, без LTO и отладочных символов: с ними линковка не влезает в 16 ГБ).
- `packaging/arch/safedrop/PKGBUILD` собирает SafeDrop для Arch прямо из исходников с GitHub (`makepkg -si`).
- Без WebRTC кнопки звонка, демонстрации и камеры говорят, чего не хватает, а входящий звонок сразу отклоняется, чтобы у звонящего не висели гудки.

### Исправлено
- Код только для Windows (меню Проводника, ярлык для уведомлений, мигание на панели задач) больше не мешает сборке на других системах. Под Linux в настройках скрыты кнопки Firewall, меню Проводника и страниц «Параметров Windows». Обновление через SafeDrop и сброс запрета микрофона на Linux честно говорят, что их нет.
- Звонки и демонстрации используют `bundlePolicy: "max-bundle"` (всё одним транспортом). WebRTC в WebKitGTK не поддерживает политику по умолчанию (`balanced`), и соединение с ним обрывалось.
- Описание программы в `Cargo.toml` было в сломанной кодировке и попадало в меню приложений Linux; у ярлыка появилась категория «Сеть».
- В подсказке «Групп нет» широкий «＋» заменён обычным «+»: без шрифтов CJK на Linux он показывался квадратиком.
- **Камера и микрофон на Linux падали с «Invalid constraint».** Сохранённое устройство (в WebKit его идентификатор меняется между запусками) и жёсткие пределы камеры WebKit не находил и отказывал. Теперь при неудаче SafeDrop пробует то же устройство мягко, потом любое.
- WebKit отдавал список устройств без названий и с пустыми идентификаторами («Микрофон 1»), выбранный микрофон не запоминался — окну SafeDrop теперь разрешено видеть устройства.
- Звонок с ошибкой микрофона всегда показывал «Микрофон заблокирован», даже когда микрофон просто не нашёлся. Теперь окно только при настоящем запрете, иначе — сообщение с причиной. На Linux в окне свои подсказки и нет кнопки «Сбросить запрет».
- Кнопка в окне подсказки показывала SVG-разметку текстом вместо иконки (и в Windows).
- Демонстрация экрана на Linux больше не спрашивает про звук WebView2: WebKit не захватывает системный звук, показ сразу идёт без него.

## [0.3.30] — 2026-11-03

### Безопасность
- Правки и реакции принимаются только от участников этого чата. Ник берётся из профиля собеседника, а не из самого сообщения. Удаление группы, выход из неё, приглашения и переименование — только от участников группы.
- Докачка файла без вопроса — только того же файла (имя и размер), который вы уже приняли.
- Синхронизация истории проверяет картинки и аудио так же строго, как обычные сообщения.
- Тема с внешними ссылками (`@import`, `url(http…)`) перед импортом спрашивает подтверждение. Отказ вырезает только эти куски.

### Исправлено
- Правка своего сообщения после смены ника теперь доходит до собеседника.
- Hello больше не шлёт все правки и реакции каждые 30 секунд. Догоняются только свежие, по одному разу и по очереди.
- История чатов пишется на диск в фоне одним сохранением, через временный файл. Сбой посреди записи больше не стирает историю, а команды чата не ждут диск.
- «Очистить кэш» не трогает скачиваемый сейчас файл, чистит части для докачки и правильные папки WebView2.
- Отправитель шлёт ровно заявленный размер файла.
- Глобальный поиск: сортировка по дате, без лишних загрузок, новые результаты не перебиваются старыми.
- Ошибки сохранения настроек показываются. Карточка справа сбрасывается после удаления группы.
- Микрофон после «Тест микрофона» вне звонка отпускается через 15 секунд.
- Значения по умолчанию для старых файлов настроек совпадают с настройками нового пользователя.

## [0.3.29] — 2026-11-02

Ночная проверка всего кода: исправлено больше 40 ошибок. Новых функций нет.

### Безопасность
- **Чужой ПК в сети больше не может выполнить код в SafeDrop через аватарку или картинку в чате.** Раньше в «аватарку» можно было спрятать команду, и она срабатывала, как только аватарка показывалась (контакт, входящий звонок, чат). Теперь принимаются только настоящие картинки — и при приёме, и при показе.
- **Сайт во встроенном браузере больше не может запустить программу на компьютере.** Ссылки с «необычными» адресами (`file:`, `search-ms:`, `ms-…:`) раньше молча открывались системой. Теперь системе отдаются только `mailto:` и `tel:`.
- «Смотреть вместе» и «Листать вместе» слушаются только участников текущего звонка: посторонний в сети не может остановить видео, увести браузер на свою страницу или закрыть его.
- Сетевые сообщения и заголовки файлов теперь ограничены по размеру и времени: зависший или вредный собеседник не может занять всю память или навсегда повесить соединение.

### Звонки
- **Микрофон выключается после звонка.** Раньше после первого звонка (или кнопки «Тест микрофона») микрофон оставался захваченным до выхода из программы.
- **Смена микрофона во время звонка** больше не делает вас немым для собеседника.
- Если при ответе на звонок микрофон недоступен, звонящий перестаёт слышать гудки и получает отбой, а вы — подсказку.
- Камера в настройках больше не остаётся включённой после закрытия панели.
- Гудки и мелодии больше не копят звуковые объекты (раньше за минуту звонка их набиралось десятки); мелодия звонка не возвращается после того, как звонок уже принят; длинные свои звуки уведомлений не обрываются на 6-й секунде.
- Проверка гудков в настройках больше не обрывает звонок настоящего собеседника.

### Чаты и группы
- **Сообщения с несколькими фото доставляются.** Раньше сообщение больше 1 МБ (примерно от 4 фото) молча не доходило и пересылалось каждые 30 с.
- **История чата больше не пересылается целиком каждые 30 секунд** в длинных чатах (больше 500 сообщений).
- Своё сообщение в группе больше не приходит самому себе с уведомлением Windows.
- Удалённый из группы участник больше не возвращается при следующем сообщении; «Выйти из группы» работает и на ПК с несколькими сетями (Hyper-V, WSL, Radmin).
- Вышедшая группа больше не воскресает из старой записи о приглашении.
- Не отправленное сообщение остаётся в поле ввода (с картинками), а не пропадает.

### Настройки и контакты
- **Смена ника, аватарки или папки приёма больше не откатывается**, когда потом меняешь любую другую настройку.
- **Поиск в настройках больше не ломает поля:** после очистки поиска имя ПК, порты и галочки сбрасывались, а следующее «Сохранить» записывало пустые значения.
- Повторное добавление уже существующего контакта больше не стирает его ник, аватарку и адреса.
- Изменения настроек, контактов и удалённые сообщения больше не теряются при сохранении на диск, если в этот момент работала фоновая проверка сети.
- Контакт, доступный только через второй адрес (например, Radmin), больше не «выпадает» из сети каждые 5 секунд и не обрывает звонок.
- Пресеты тем больше не портятся правкой CSS; в импортированной теме игнорируется фон по сетевому пути.
- «Сбросить всё» теперь забывает и группы, и пункт меню Проводника полностью.

### Передача файлов
- Файл больше не может оказаться в папке программы вместо папки приёма.
- Два файла с одинаковым именем (`photo.jpg` и `photo.png`) больше не портят друг друга при одновременном приёме, и один не перезаписывает другой.
- При обрыве без ошибки передача больше не висит «в процессе» вечно (60 с без данных — обрыв, докачка продолжит).
- Отменённая получателем докачка больше не начинается заново сама.
- Две попытки докачать один файл больше не дописывают его дважды.
- Получатель не записывает больше заявленного размера.

### Браузер и «Смотреть вместе»
- Сообщения чата в панели браузера больше не показываются дважды; уведомления не дублируются.
- Реклама на YouTube у одного больше не перематывает видео у всех.
- Одновременная прокрутка у двух людей больше не «дёргает» страницу туда-обратно.
- «Закрыть у всех» не закрывает браузер у тех, кто не листает вместе.
- «+ В очередь» при пустой очереди больше не играет видео дважды (в плеере и в браузере).
- Плейлист с одинаковыми видео больше не крутится по кругу без режима повтора; после удаления играющего видео следующим идёт то, что было за ним.
- «Повторить» в плеере теперь действительно перезагружает YouTube после сбоя сети.
- В узком окне браузера кнопки больше не уезжают за край.
- Двойной клик по «Браузер» больше не выдаёт ошибку.

Отчёт о проверке: [docs/audit-2026-11-02.md](docs/audit-2026-11-02.md).

## [0.3.28] — 2026-11-02

### Добавлено
- **Курсоры друзей в «Листать вместе»:** у каждого участника звонка свой цвет (зелёный, красный, жёлтый, синий…), курсоры видны поверх страницы у всех, кто на ней же. Кто какого цвета — кружки в панели браузера. Имена в страницу сайта не передаются, только цвет.
- **Прокрутка вместе:** листаете колесиком, клавишами или ползунком — страница прокручивается и у остальных.
- **Кнопка «Закрыть у всех»** в панели браузера: окно браузера закрывается у всех участников звонка.
- **Повтор в «Смотреть вместе»:** кнопка в плеере переключает «плейлист по кругу» → «повтор этого видео» → «выключен», режим общий для всех.
- Полоска загрузки страницы в панели браузера.

### Исправлено
- **Видео из плейлиста больше не пропадают при переключении:** очередь стала плейлистом, включённое видео подсвечивается и остаётся в списке.
- **Страницы иногда не синхронизировались:** переходы нумеруются, тот, кто открыл страницу последним, раз в 5 с повторяет её — потерянное сообщение больше не оставляет участников на разных страницах. Свой клик сразу после перехода друга больше не теряется.
- **Если друг открыл браузер сам, он не подхватывал общие страницы:** теперь открытый браузер присоединяется к «Листать вместе» автоматически (если не выключить режим вручную).
- **Браузер долго открывался:** крестик теперь прячет окно, а не уничтожает его — повторное открытие мгновенное. Видео и звук при этом останавливаются.

## [0.3.27] — 2026-11-02

### Исправлено
- **Окно браузера было пустым и ничего не искало** («окно браузера закрыто»): стартовая страница была `data:`-адресом, а Tauri без отдельной опции такие страницы не создаёт — оставалась только верхняя панель. Теперь стартовая страница — обычный файл приложения; если страница всё же не откроется, окно закрывается с понятной ошибкой, а не висит пустым.
- Сайт или собеседник больше не может увести окно браузера на служебные адреса приложения (`tauri.localhost` и т. п.).

### Изменено
- **Чат в браузере — панель справа во всю высоту окна** (кнопка «Чат» в панели, счётчик новых сообщений): вся переписка звонка, Enter — отправить, Shift+Enter — новая строка. Строка «Написать в звонок…» убрана.

## [0.3.26] — 2026-11-02

### Добавлено
- **Шифрование соединений (TLS 1.3):** файлы и сообщения (порты 47831 и 47832) шифруются между версиями 0.3.26+. Со старыми версиями всё работает как раньше, без шифрования: один порт принимает оба вида соединений. Звонки и демонстрация экрана были зашифрованы и раньше (WebRTC).
- **Докачка файлов:** если связь оборвалась на середине, недокачанная часть сохраняется (папка `.safedrop-partial` в папке приёма), а отправка сама повторяется до 5 раз с паузами 3–30 с и продолжается с того же места. Повторная отправка того же файла вручную тоже докачивает. Работает, когда у обоих 0.3.26 или новее; части старше недели удаляются.
- **Чат поверх видео и в браузере:** кнопка чата в плеере «Смотреть вместе» открывает переписку звонка прямо поверх видео (со счётчиком новых сообщений); в окне браузера появилось поле «Написать в звонок…», а входящие сообщения всплывают в его панели.
- **Очередь видео в «Смотреть вместе»:** любой участник добавляет ролики (кнопка «В очередь» у ссылки или в браузере на странице видео), список общий для всех, следующее включается само; можно включить ролик сразу или убрать его.
- **Приглушение видео, когда кто-то говорит:** пока собеседник в звонке говорит, звук «Смотреть вместе» и видео в окне браузера уходит до заданного уровня и возвращается через 0,7 с тишины. Настройки → Звонки и звук → «Видео во время разговора» (включено, 30 %).
- **Импорт темы из файла** (Настройки → Внешний вид и темы → Импорт): подходят файлы из папки `themes/` и экспортированные темы; если в теме нет картинки фона, остаётся своя.
- Профессиональный README со скриншотами, описанием настроек, установки и сборки.
- Раздел «Оформление автора» в README и тема `themes/sanya.safedrop-theme.json`; скриншоты сняты с этим оформлением.
- Лицензия MIT + Commons Clause: свободное использование и изменение, продажа запрещена.
- Демо-режим в браузере показывает примерные контакты и переписку.
- Описания релизов в `docs/releases/`.

### Удалено
- Steamworks SDK (`sdk/`) и неиспользуемый модуль `steam.rs` — эксперимент с Steam свёрнут.
- Устаревший архив `safedrop-update-0.3.1.zip` из репозитория и из истории git.

## [0.3.25] — 2026-11-01

Всё, что сделано после 0.3.23 (сборки 0.3.24 никому не рассылались).

### Добавлено
- **Смотреть вместе (YouTube), новая версия:** плитка в звонке, большое окно, мини-окно (перетаскивание за любое место, размер за уголок, двойной клик разворачивает), полный экран, автоскрытие панели управления, аватарки смотрящих, размытая обложка у вертикальных видео (Shorts), понятные ошибки встраивания.
- **Фоновый режим:** плеер прячется совсем, видео и звук продолжают играть; плей/пауза в панели звонка. Можно смотреть демонстрацию друга, пока играет музыка.
- **Браузер:** окно для любых сайтов со стартовой страницей (YouTube, Google, Reddit, Twitch, VK Видео, Rutube, Кинопоиск, Википедия), адресной строкой и поиском Google; ссылки «в новой вкладке» открываются в этом же окне. Сайты не имеют доступа к командам приложения.
- **Листать вместе:** страницы, которые открывает один участник, открываются у всех; управлять могут все. Если у друга браузер закрыт — кнопка «Имя в браузере» в панели звонка. Подсказки о том, дошла ли страница.
- **Синхронное видео на сайтах:** пауза, плей и перемотка видео на странице (Reddit, Twitch, VK и др.) повторяются у всех на той же странице.
- **«Смотреть вместе» из браузера:** кнопка на странице видео YouTube запускает синхронный плеер звонка.
- **Версии у друзей:** приложение передаёт свой номер версии и в звонке предлагает отправить установщик другу со старой версией.

### Исправлено
- Крестик окна YouTube/браузера закрывал всё приложение.
- «Остановить для всех» не останавливало видео, запущенное в окне браузера.
- Клик по видео ставил паузу только у себя.
- Синхронизация ломалась при расхождении часов на компьютерах и после перезапуска приложения (команды отбрасывались как старые, видео бесконечно перематывалось).
- В групповом звонке команды плеера уходили самому себе, счётчик смотрящих считал вас дважды.
- Панель управления плеером не пряталась, если видео запускалось без движения мыши.
- Значок на панели задач не мигал при новом сообщении (команда не была зарегистрирована).

### Изменено
- Удалён неиспользуемый код; компиляция Rust без предупреждений.

## [0.3.19 – 0.3.23] — 2026-10-31

### Добавлено
- Первая версия «Смотреть вместе»: кадры `yt-sync` между компьютерами, оверлей плеера, мини-окно, кнопка в экране звонка.

### Исправлено
- Ошибки синтаксиса и дубли функций в интерфейсе, из-за которых окно не загружалось.

## [0.3.18] — 2026-10-28

### Исправлено
- Галочки доставки сообщений обновляются во всех чатах.
- Значки «печатает…» в списке контактов.

### Добавлено
- Базовая панель YouTube с синхронизацией через сигнальный канал.

## [0.3.16-stable] — 2026-10-24

Проверенная стабильная версия до появления совместного просмотра.

### Возможности
- Передача файлов и папок, приём в `LoadDrop`, автоприём от доверенных.
- Личные и групповые чаты: картинки, аудио, удаление, синхронизация истории, галочки доставки.
- Звонки 1:1 и групповые, демонстрация экрана со звуком, просмотр демонстрации в большом окне и мини-окне.
- Шумодав, громкости участников, интерфейс звонка в стиле Discord.
- Статусы «в звонке / показывает экран», раздача обновлений контактам, темы оформления.

## [0.3.12] — 2026-10-23

Ранняя сборка линейки 0.3: файлы, чат, звонки и демонстрация экрана. Подробный список изменений этой версии не сохранился.
