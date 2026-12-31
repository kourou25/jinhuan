-- Optional sender-declared presentation metadata. Never used for authorization.
ALTER TABLE chat_messages ADD COLUMN client_tag TEXT
  CHECK (client_tag IN ('web', 'cli', 'cli:rainbow', 'rainbow', 'app'));
