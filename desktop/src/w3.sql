PRAGMA application_id = 1179472720;
PRAGMA user_version = 3;
CREATE TABLE sessions(token_hash TEXT PRIMARY KEY, actor_id TEXT NOT NULL, type TEXT NOT NULL, projects TEXT NOT NULL, expires_at TEXT NOT NULL, capabilities TEXT NOT NULL);
CREATE TABLE workspace_chat_layout(slot INTEGER PRIMARY KEY CHECK(slot=1), visible INTEGER NOT NULL CHECK(visible IN (0,1)), mode TEXT NOT NULL CHECK(mode IN ('sidebar','full')), width INTEGER NOT NULL CHECK(width BETWEEN 280 AND 720));
CREATE TABLE workspace_appearance(slot INTEGER PRIMARY KEY CHECK(slot=1), theme TEXT NOT NULL CHECK(theme IN ('apricot','mist','pine')), tooltips INTEGER NOT NULL CHECK(tooltips IN (0,1)), mode TEXT NOT NULL DEFAULT 'light' CHECK(mode IN ('light','dark','system')), language TEXT CHECK(language IN ('zh-CN','en')), recent_styles TEXT);
CREATE TABLE workspace_guide(slot INTEGER PRIMARY KEY CHECK(slot = 1), preference TEXT NOT NULL CHECK(preference IN ('skipped', 'completed')));
CREATE TABLE mapping_projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, version_id TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE workspace_external_shares(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id),
        session_key TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
        revision INTEGER NOT NULL, initial_snapshot TEXT NOT NULL, roots TEXT NOT NULL, members TEXT NOT NULL);
CREATE INDEX workspace_external_shares_session ON workspace_external_shares(session_key, project_id);
CREATE TABLE workspace_external_share_requests(
        project_id TEXT NOT NULL, owner_id TEXT NOT NULL, request_key TEXT NOT NULL, request_digest TEXT NOT NULL,
        share_id TEXT NOT NULL UNIQUE REFERENCES workspace_external_shares(id) ON DELETE CASCADE,
        PRIMARY KEY(project_id, owner_id, request_key));
CREATE TABLE workspace_external_operations(
        project_id TEXT NOT NULL REFERENCES mapping_projects(id), command_id TEXT NOT NULL,
        preview_id TEXT NOT NULL UNIQUE, session_key TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
        actor_id TEXT NOT NULL, request TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(project_id, command_id));
CREATE TABLE mapping_project_directories(project_id TEXT PRIMARY KEY REFERENCES mapping_projects(id), path TEXT NOT NULL UNIQUE, identity TEXT NOT NULL UNIQUE);
CREATE TABLE mapping_cards(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_receipts(project_id TEXT NOT NULL REFERENCES mapping_projects(id), command_id TEXT NOT NULL, actor_id TEXT NOT NULL, request TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(project_id, command_id));
CREATE TABLE mapping_changes(project_id TEXT NOT NULL REFERENCES mapping_projects(id), revision INTEGER NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(project_id, revision));
CREATE TABLE mapping_import_archive(project_id TEXT PRIMARY KEY REFERENCES mapping_projects(id), research TEXT, history TEXT, changes TEXT, extensions TEXT);
CREATE TABLE mapping_import_edit_times(project_id TEXT NOT NULL REFERENCES mapping_projects(id), card_id TEXT NOT NULL, edited_at TEXT NOT NULL, PRIMARY KEY(project_id, card_id));
CREATE TABLE mapping_assets(project_id TEXT NOT NULL REFERENCES mapping_projects(id), id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(project_id,id));
CREATE TABLE mapping_media_tickets(project_id TEXT NOT NULL, ticket TEXT NOT NULL, card_id TEXT NOT NULL, block_id TEXT NOT NULL, state TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY(project_id,ticket));
CREATE TABLE mapping_versions(
      project_id TEXT NOT NULL REFERENCES mapping_projects(id), domain TEXT NOT NULL,
      id TEXT NOT NULL, version_id TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY(project_id,domain,id,version_id));
CREATE TRIGGER mapping_versions_no_update BEFORE UPDATE ON mapping_versions
        BEGIN SELECT RAISE(ABORT, 'Immutable version'); END;
CREATE TRIGGER mapping_versions_no_delete BEFORE DELETE ON mapping_versions
        BEGIN SELECT RAISE(ABORT, 'Immutable version'); END;
CREATE TABLE fw_owners(
 kind TEXT NOT NULL, key TEXT NOT NULL, owner TEXT NOT NULL, block TEXT NOT NULL,
 project TEXT NOT NULL REFERENCES mapping_projects(id),
 CHECK(kind IN ('block','inline')),
 PRIMARY KEY(kind,key,owner,block,project)
) WITHOUT ROWID;
CREATE TABLE fw_pending(
 project TEXT NOT NULL, id TEXT NOT NULL, version TEXT NOT NULL,
 PRIMARY KEY(project,id,version)
) WITHOUT ROWID;
CREATE TRIGGER fw_claim AFTER INSERT ON mapping_versions WHEN NEW.domain='body'
BEGIN
 INSERT INTO fw_pending VALUES(NEW.project_id,NEW.id,NEW.version_id);
END;
CREATE TABLE fw_part(
 p TEXT NOT NULL,k TEXT NOT NULL,n INTEGER NOT NULL,code TEXT NOT NULL,
 data BLOB,pg TEXT,off INTEGER NOT NULL,PRIMARY KEY(p,k),
 CHECK(length(k)=64 AND n BETWEEN 1 AND 8388608),
 CHECK((code IN ('plain','zstd') AND data IS NOT NULL AND pg IS NULL AND off=0)
 OR (code='page' AND data IS NULL AND pg IS NOT NULL AND off>=0 AND off+n<=16777216)),
 FOREIGN KEY(p,pg) REFERENCES fw_page(p,pg),FOREIGN KEY(p) REFERENCES mapping_projects(id)) STRICT;
CREATE TABLE fw_page(p TEXT NOT NULL,pg TEXT NOT NULL,n INTEGER NOT NULL,data BLOB NOT NULL,
 PRIMARY KEY(p,pg),CHECK(length(pg)=64 AND n BETWEEN 1 AND 16777216),FOREIGN KEY(p) REFERENCES mapping_projects(id)) STRICT;
CREATE TABLE fw_mark(p TEXT NOT NULL,t TEXT NOT NULL,k TEXT NOT NULL,v TEXT NOT NULL,
 PRIMARY KEY(p,t,k),CHECK(t IN ('versions','changes','receipts','native') AND length(v)=64),
 FOREIGN KEY(p) REFERENCES mapping_projects(id)) STRICT, WITHOUT ROWID;
CREATE TABLE fw_native (
    project TEXT NOT NULL, doc TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq > 0),
    cmd TEXT NOT NULL, prev TEXT NOT NULL, update_bytes BLOB NOT NULL,
    digest TEXT NOT NULL, state_digest TEXT NOT NULL,
    PRIMARY KEY(project,doc,seq), UNIQUE(project,doc,cmd),
    CHECK(doc='canvas' OR (substr(doc,1,5)='body:' AND length(doc)>5)),
    CHECK(length(update_bytes)>0 AND length(digest)=64 AND length(state_digest)=64),
    CHECK((seq=1 AND prev='') OR (seq>1 AND length(prev)=64)),
    FOREIGN KEY(project,cmd) REFERENCES mapping_receipts(project_id,command_id)
  ) STRICT;
CREATE TABLE fw_snapshot(
  project TEXT NOT NULL,doc TEXT NOT NULL,seq INTEGER NOT NULL CHECK(seq>0),
  digest TEXT NOT NULL CHECK(length(digest)=64), bytes BLOB NOT NULL CHECK(length(bytes)>0),
  PRIMARY KEY(project,doc),FOREIGN KEY(project,doc,seq) REFERENCES fw_native(project,doc,seq)
 ) STRICT;
CREATE TABLE fw_native_archive(
  project TEXT PRIMARY KEY REFERENCES mapping_projects(id),source TEXT NOT NULL,
  root TEXT NOT NULL CHECK(length(root)=64),bytes BLOB NOT NULL CHECK(length(bytes)>0)
 ) STRICT;
CREATE TABLE fw_anchor(
  project TEXT NOT NULL,doc TEXT NOT NULL,source TEXT NOT NULL,basis TEXT NOT NULL,
  PRIMARY KEY(project,doc),FOREIGN KEY(project,doc,basis) REFERENCES fw_native(project,doc,cmd)
 ) STRICT;
CREATE TABLE mapping_history(project_id TEXT PRIMARY KEY REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_card_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_tags(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_search_state(project_id TEXT PRIMARY KEY REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_texts(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_text_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_shapes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_shape_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_videos(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_video_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_strokes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_stroke_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_images(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_image_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_connectors(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_connector_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_groups(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_group_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_containment(project_id TEXT NOT NULL REFERENCES mapping_projects(id), item_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(project_id,item_id));
CREATE TABLE mapping_attachments(project_id TEXT NOT NULL REFERENCES mapping_projects(id), item_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(project_id,item_id));
CREATE TABLE mapping_frames(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
CREATE TABLE mapping_frame_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));
CREATE TABLE mapping_cuts(project_id TEXT NOT NULL REFERENCES mapping_projects(id),
    cut_id TEXT NOT NULL, version_id TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL,
    source_revision INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(project_id, cut_id));
CREATE TABLE mapping_organize_tasks(
    project_id TEXT NOT NULL REFERENCES mapping_projects(id), id TEXT NOT NULL, card_id TEXT NOT NULL,
    scope TEXT NOT NULL, task TEXT NOT NULL,
    PRIMARY KEY(project_id,id), UNIQUE(project_id,scope)
  );
CREATE TABLE mapping_organize_requests(
    project_id TEXT NOT NULL, id TEXT NOT NULL, request TEXT NOT NULL, task_id TEXT NOT NULL,
    PRIMARY KEY(project_id,id), FOREIGN KEY(project_id,task_id) REFERENCES mapping_organize_tasks(project_id,id)
  );
CREATE INDEX mapping_organize_card ON mapping_organize_tasks(project_id,card_id);
