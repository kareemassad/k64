BEGIN IMMEDIATE;
CREATE INDEX IF NOT EXISTS continuations ON positions(game,ply);
CREATE INDEX IF NOT EXISTS decisions ON positions(pos,game,ply);
CREATE INDEX IF NOT EXISTS summaries ON games(id,side,white,black,result,played,level);
CREATE INDEX IF NOT EXISTS families ON games(
    substr(opening,1,instr(opening||':',':')-1),played DESC,id DESC,side,white,black,result,level);
CREATE INDEX IF NOT EXISTS library_page ON games(
    played DESC,utc DESC,id DESC,white,black,opening,eco,result,source,side,level,errors);
DROP INDEX IF EXISTS pos_idx;
DROP INDEX IF EXISTS opening_family;
DROP INDEX IF EXISTS listing;
DROP INDEX IF EXISTS played_time;
COMMIT;
