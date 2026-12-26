# 群机器人 Webhook

群成员可以在「成员与设置 → 群机器人」登记命令和回调。每个群使用一个机器人身份，每份配置有自己的推送令牌、回调签名和维护者。群成员可以查看命令、描述和维护者。维护者本人可以编辑、暂停、删除、轮换凭证和查看投递记录。

登记时每行填写一个命令及其描述，例如 `/status 查询服务状态`。同群命令名唯一，命令大小写等同。群里发送 `/help` 可查看已启用的命令和描述。群管可以在群机器人设置中填写站内帖子链接，群里发送 `/doc` 即可打开该帖。

已有数据库需依次应用未执行的迁移，包括 `migrations/0222_unified_chat_bots.sql`、`migrations/0223_chat_bot_conversation_limits.sql` 和 `migrations/0280_chat_bot_media_origin.sql`。新库通过 `schema.sql` 初始化。启用回调时，配置随机签名密钥 `CHAT_BOT_WEBHOOK_KEY` 和站点允许的回调地址。回调必须直接接收 POST，重定向会视为投递失败。

## 推送到群聊

在自己的配置中复制推送地址和令牌。

```sh
curl "$PUSH_URL" \
  -H "Authorization: Bearer $PUSH_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: service-up-42" \
  --data '{"text":"备份已完成"}'
```

响应包含 `message_id` 和 `group_id`。相同的幂等键重发相同内容时返回原消息 ID。群内机器人每分钟最多发送 30 条消息。

登记后可以把推送地址末尾的 `/messages` 换成 `/status` 检查所属群和权限。勾选图库读取权限后，可以用同一个令牌调用同一安装路径下的 `/gallery/days` 和 `/gallery/memes`，沿用站内图库的查询参数及维护者的可见范围。

### 推送图片和视频

把推送地址末尾的 `/messages` 换成 `/uploads`，用同一个令牌上传附件。

```sh
curl "$UPLOAD_URL" \
  -H "Authorization: Bearer $PUSH_TOKEN" \
  -F 'file=@photo.jpg' \
  -F 'nonce=unique-upload-operation-42'
```

每个文件最大 20 MiB。把返回的 `key` 放进推送请求的 `media` 数组。每条消息最多 12 个附件，正文可留空。视频封面也需要上传，并把封面的 key 放进 `poster`。设 `blur: 1` 时，群里先显示模糊预览。

```json
{
  "text": "图片和视频",
  "media": [
    {"key": "图片的 key", "blur": 1},
    {"key": "视频的 key", "poster": "封面的 key", "kind": "v", "w": 1280, "h": 720}
  ]
}
```

## 接收和回复指令

群成员发出 `/status api` 时，尽欢向该命令的回调发送 `type` 为 `chat.command` 的 JSON。其他字段有 `event_id`、`installation_id`、`group_id`、`message_id`、`bot_username`、`sender_id`、`sender_username`、`command`、`args` 和 `created_at`。已有的 `@bot_… /status api` 形式也可以使用。命令名须写在第一行；`args` 可以从同一行或下一行开始，换行使用 `\n`，首尾空白会被去掉。指令正文最多 2000 字符，包含命令名、显式地址（如有）和分隔空白，因此参数的可用长度随前缀变化；超过正文上限的指令不会投递。

命令消息有附件时，回调另带 `media` 数组；无附件时不含该字段。应用迁移 `0280` 前已排队的旧事件也不会带 `media`。每项包括：

- `url`：站点 `/img/...` 的绝对地址，指向附件本身（视频和实况不是封面）。该地址不带签名，仍受站点访问控制；私有资源可能需要登录，机器人可能无法获取。
- `kind`：普通图片 `image`、视频 `video`（`v`）、实况照片 `live`（`l`）、GIF `gif`（`g`）、文件 `file`（`f`）。
- `w`、`h`：宽、高，单位为像素；没有尺寸信息时为 `null`。

`url` 需要登录态，机器人通常拿不到。要读取附件字节，用推送 Token 请求：

```bash
curl "https://52dmeme.com/api/chat-bots/<安装编号>/events/<event_id>/media/<序号>" \
  -H "Authorization: Bearer $PUSH_TOKEN" -o attachment
```

`序号` 从 0 开始，与 `media` 数组顺序一致。只返回 PNG、JPEG、WebP 静态图片；视频、实况、GIF 和文件返回 415。事件须属于本安装、在一小时内创建，源消息未删除也未编辑，否则返回 404。

开放画像后，回调在指令提到本群成员的昵称或外号时附带 `personas` 数组。匿名群、`chat` 对话和未匹配成员的指令不含该字段。每项包括 `user_id`、命中的名字 `name`、昵称 `display`、本人填写的长相 `look` 和特点 `memory`（未填为空串），以及 `has_image`。成员没有填写画像时也可按昵称匹配。取图优先使用本人上传的形象图，其次使用头像。

```bash
curl "https://52dmeme.com/api/chat-bots/<安装编号>/events/<event_id>/personas/<user_id>/image" \
  -H "Authorization: Bearer $PUSH_TOKEN" -o persona
```

站点可通过 `CHAT_BOT_PERSONAS_ENABLED` 管理机器人画像权限。未配置时，须同时启用全站生图空间（`IMAGE_SPACE_ENABLED=1`）和当前群的生图空间，且符合该群访问策略。设为 `1` 后，所有非匿名群的机器人都可独立获得指令提到的成员画像，网页生图空间仍沿用原开关。设为 `0` 则禁用机器人画像。上述设置不影响普通指令附件。

取图会重新检查当前权限、存储状态、群成员资格和指令匹配结果。关闭画像后，画像图接口返回 404。

两种取图接口都只接受正在投递或已投递的事件。原消息一经编辑，即使恢复原文也不能继续取图。以文件发送的图片、动态 WebP 和 APNG 均返回 415。

想接入对话时，给自己的回调登记「聊天身份名」。每群可以有多个身份。群友发送 `@机器人 你好` 或 `/chat 你好` 时，选中的回调收到同样的 `type: "chat.command"`，其中 `command: "chat"`、`args: "你好"`，并附上 `chat_name` 和 `conversation_id`。接收端以 `conversation_id` 保存上下文。重新选择身份会签发新的会话编号。

只有一个可用身份时自动选用。有多个且群友还没有选过时，群里先列出身份，发送 `/chat 选择 身份名` 后会继续处理刚才的消息。选择按群和用户保存。发送 `@机器人 切换身份` 或 `/chat 切换身份` 可以重新选择。只有艾特且没有正文时不触发。

群管可以设置每次会话的轮次上限，默认 0 表示不限。普通对话事件用 `reply_event_id` 成功回复后累计一轮，重复推送同一回复仍算一轮。开启上限时，每个会话等当前回复后再收下一轮，未回复的普通事件保留十分钟。最后一轮的请求带 `last_turn: true`，回调沿用原来的回复接口。

群管可以配置结束口令、处理方式和站点结束语。成员发送 `@机器人 结束会话` 或 `/chat 结束会话` 时使用本群的实际口令。

- 站点直接结束会话并发送配置好的结束语，结束口令不会送往回调。
- 由回调方结束时，口令以 `command: "chat"` 传入，附带 `end_requested: true`。回调用 `reply_event_id` 发送自定义结束语即可完成关闭。回调模式下也可以在任意普通对话回复中加 `end_conversation: true` 提前结束会话，或在最后一轮用自己的结束语收尾。
- 达到上限时，站点在最后一轮回复后关闭会话。回调方未自行收尾时，站点发送配置好的结束语。关闭后，下次艾特会重新提供身份选择。

接收端用签名密钥字符串的 UTF-8 字节，对 `X-Jinhuan-Timestamp + "." + 原始请求正文` 计算 HMAC-SHA256。对比十六进制结果和 `X-Jinhuan-Signature` 中 `sha256=` 后的值，并核对时间窗口。拿到已验证的 `sender_id` 后，可以按指令检查调用者权限。

接收后尽快返回 2xx。失败会重试，按 `event_id` 去重。用同一配置的推送地址发送 `{"text":"API 正常","reply_event_id":"收到的事件 ID"}`，消息会引用触发指令的原消息。每个事件支持一条引用回复，重试返回原回复 ID。还可以继续推送不带引用的消息。
