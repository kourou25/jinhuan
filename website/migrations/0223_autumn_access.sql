-- Index the assets of protected posts so old image links cannot bypass the post gate.
CREATE TABLE autumn_private_assets (
  asset TEXT NOT NULL,
  meme_id INTEGER NOT NULL REFERENCES memes(id) ON DELETE CASCADE,
  original_only INTEGER NOT NULL CHECK (original_only IN (0,1)),
  PRIMARY KEY (asset,meme_id)
) WITHOUT ROWID;
CREATE INDEX autumn_private_assets_meme ON autumn_private_assets(meme_id);

CREATE VIEW autumn_asset_sources AS
 SELECT id meme_id, '/img/'||image_key asset, 0 original_only FROM memes WHERE image_key IS NOT NULL
 UNION ALL SELECT id,image_url,0 FROM memes WHERE image_url IS NOT NULL
 UNION ALL SELECT id,thumb_url,0 FROM memes WHERE thumb_url IS NOT NULL
 UNION ALL
 SELECT m.id, a.value, (a.key IN ('o') OR json_extract(g.value,'$.k')='f') IS TRUE
 FROM memes m, json_each(CASE WHEN json_valid(m.gallery) THEN m.gallery ELSE '[]' END) g,
 json_each(CASE g.type WHEN 'object' THEN g.value ELSE '{}' END) a
 WHERE a.key IN ('u','t','v','o','external_url','external_video') AND a.type='text'
 UNION ALL SELECT p.meme_id, json_extract(CASE WHEN json_valid(l.data) THEN l.data ELSE '{}' END,'$.img'),1
 FROM puzzles p JOIN puzzle_layers l ON l.puzzle_id=p.id;

INSERT OR IGNORE INTO autumn_private_assets(asset,meme_id,original_only)
 SELECT asset,meme_id,MAX(original_only) FROM autumn_asset_sources s WHERE asset IS NOT NULL AND asset<>''
 AND EXISTS(SELECT 1 FROM meme_tags WHERE meme_id=s.meme_id AND tag IN ('死如秋叶','生如夏花')) GROUP BY asset,meme_id;

CREATE TRIGGER autumn_asset_tag_insert AFTER INSERT ON meme_tags WHEN NEW.tag IN ('死如秋叶','生如夏花') BEGIN
 INSERT OR REPLACE INTO autumn_private_assets(asset,meme_id,original_only)
 SELECT asset,meme_id,MAX(original_only) FROM autumn_asset_sources WHERE meme_id=NEW.meme_id AND asset IS NOT NULL AND asset<>'' GROUP BY asset,meme_id;
END;
CREATE TRIGGER autumn_asset_tag_delete AFTER DELETE ON meme_tags WHEN OLD.tag IN ('死如秋叶','生如夏花') BEGIN
 DELETE FROM autumn_private_assets WHERE meme_id=OLD.meme_id
 AND NOT EXISTS(SELECT 1 FROM meme_tags WHERE meme_id=OLD.meme_id AND tag IN ('死如秋叶','生如夏花'));
END;
CREATE TRIGGER autumn_asset_tag_update AFTER UPDATE OF tag,meme_id ON meme_tags WHEN OLD.tag IN ('死如秋叶','生如夏花') OR NEW.tag IN ('死如秋叶','生如夏花') BEGIN
 DELETE FROM autumn_private_assets WHERE meme_id=OLD.meme_id
 AND NOT EXISTS(SELECT 1 FROM meme_tags WHERE meme_id=OLD.meme_id AND tag IN ('死如秋叶','生如夏花'));
 INSERT OR REPLACE INTO autumn_private_assets(asset,meme_id,original_only)
 SELECT asset,meme_id,MAX(original_only) FROM autumn_asset_sources WHERE meme_id=NEW.meme_id AND NEW.tag IN ('死如秋叶','生如夏花') AND asset IS NOT NULL AND asset<>'' GROUP BY asset,meme_id;
END;
CREATE TRIGGER autumn_asset_meme_update AFTER UPDATE OF image_key,image_url,thumb_url,gallery ON memes
 WHEN EXISTS(SELECT 1 FROM meme_tags WHERE meme_id=NEW.id AND tag IN ('死如秋叶','生如夏花')) BEGIN
 DELETE FROM autumn_private_assets WHERE meme_id=NEW.id;
 INSERT OR REPLACE INTO autumn_private_assets(asset,meme_id,original_only)
 SELECT asset,meme_id,MAX(original_only) FROM autumn_asset_sources WHERE meme_id=NEW.id AND asset IS NOT NULL AND asset<>'' GROUP BY asset,meme_id;
END;
