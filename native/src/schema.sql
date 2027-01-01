PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS games(
  id INTEGER PRIMARY KEY, fingerprint TEXT UNIQUE, white TEXT, black TEXT, played TEXT,
  opening TEXT, eco TEXT, result TEXT, source TEXT, side TEXT, level INTEGER DEFAULT 0,
  errors INTEGER DEFAULT 0, pgn TEXT, data TEXT);
CREATE INDEX IF NOT EXISTS by_date ON games(played DESC,id DESC);
CREATE INDEX IF NOT EXISTS by_level ON games(level);
CREATE INDEX IF NOT EXISTS by_opening ON games(eco,side,result,level,errors);
CREATE TABLE IF NOT EXISTS positions(pos TEXT,game INTEGER,ply INTEGER);
CREATE TABLE IF NOT EXISTS drills(game INTEGER,ply INTEGER,theme TEXT,dropby REAL,
  due TEXT DEFAULT '',box INTEGER DEFAULT 0,PRIMARY KEY(game,ply));
CREATE INDEX IF NOT EXISTS themes ON drills(theme,dropby DESC);
CREATE TABLE IF NOT EXISTS attempts(day TEXT,game INTEGER,ply INTEGER,correct INTEGER,
  PRIMARY KEY(day,game,ply));
CREATE TABLE IF NOT EXISTS game_keys(remote TEXT PRIMARY KEY, game INTEGER);
CREATE TABLE IF NOT EXISTS coaching(cache_key TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(site TEXT PRIMARY KEY,user TEXT,auto INTEGER,checked INTEGER DEFAULT 0,months TEXT DEFAULT '[]',status TEXT DEFAULT '');


-- Reclassify old reviews on read, preserving their drill schedules.
CREATE VIEW IF NOT EXISTS review_tags AS
 SELECT d.game,d.ply,d.dropby,d.due,d.box,
   CASE WHEN d.theme='Loose piece' AND EXISTS(
      SELECT 1 FROM games g WHERE g.id=d.game
        AND instr(json_extract(g.data,'$['||d.ply||'].san'),'x')>0
        AND substr(json_extract(g.data,'$['||d.ply||'].uci'),3,2)
          = substr(json_extract(g.data,'$['||d.ply||'].pv[0]'),3,2)
   ) THEN 'Exchange' ELSE d.theme END theme
 FROM drills d;

-- Highest completed single-thread search for an exact game prefix.
CREATE TABLE IF NOT EXISTS depth_scores(
    prefix BLOB PRIMARY KEY, depth INTEGER NOT NULL, score TEXT NOT NULL
) WITHOUT ROWID;
