use anyhow::{Result, anyhow, ensure};
use pgn_reader::{Outcome, RawComment, RawTag, SanPlus, Visitor};
use serde_json::{Value as V, json};
use shakmaty::{CastlingMode, Chess, EnPassantMode, Move, Position, fen::Fen, uci::UciMove};
use std::{
    collections::{BTreeMap, HashMap},
    ops::ControlFlow::{self, Break, Continue},
    sync::LazyLock,
};

pub fn position(s: &str) -> Result<Chess> {
    s.parse::<Fen>()?
        .into_position(CastlingMode::Standard)
        .map_err(|_| anyhow!("Invalid chess position"))
}
pub fn fen(b: &Chess) -> String {
    Fen::from_position(b, EnPassantMode::Legal).to_string()
}
pub fn key(s: &str) -> &str {
    s.rsplitn(3, ' ').last().unwrap_or(s)
}
pub fn uci(m: Move) -> String {
    UciMove::from_standard(m).to_string()
}
pub fn parse(b: &Chess, s: &str) -> Result<Move> {
    let u: UciMove = s.parse()?;
    ensure!(!u.is_null(), "Null move");
    Ok(u.to_move(b)?)
}
pub fn legal(s: &str) -> Result<V> {
    Ok(json!(
        position(s)?
            .legal_moves()
            .into_iter()
            .map(uci)
            .collect::<Vec<_>>()
    ))
}
pub fn preview(start: &str, moves: &[V]) -> Result<V> {
    let mut b = position(start)?;
    let mut rows = vec![];
    for token in moves {
        let m = parse(&b, token.as_str().unwrap_or_default())?;
        let effect = crate::coach::effect(&b, m);
        let san = SanPlus::from_move_and_play_unchecked(&mut b, m).to_string();
        rows.push(json!({"uci":token,"san":san,"fen":fen(&b),"effect":effect}));
    }
    Ok(V::Array(rows))
}
pub static BOOK: LazyLock<HashMap<&'static str, [String; 2]>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../assets/book.json")).unwrap());
pub type Tags = BTreeMap<String, String>;
pub struct Game {
    pub tags: Tags,
    pub rows: Vec<V>,
    pub eco: String,
    pub opening: String,
    pub text: String,
    board: Chess,
}
impl Game {
    pub fn tag(&self, k: &str) -> &str {
        self.tags.get(k).map(String::as_str).unwrap_or("")
    }
    pub fn pgn(&self) -> String {
        let mut s = String::new();
        for (k, v) in &self.tags {
            s.push_str(&format!(
                "[{k} \"{}\"]\n",
                v.replace('\\', "\\\\").replace('"', "\\\"")
            ));
        }
        s.push('\n');
        s.push_str(&self.text);
        s.push_str(self.tag("Result"));
        s
    }
}
pub struct Parser;
impl Visitor for Parser {
    type Tags = Tags;
    type Movetext = Game;
    type Output = Option<Game>;
    fn begin_tags(&mut self) -> ControlFlow<Self::Output, Tags> {
        Continue(Tags::new())
    }
    fn tag(&mut self, t: &mut Tags, name: &[u8], value: RawTag<'_>) -> ControlFlow<Self::Output> {
        if t.len() >= 128 || value.as_bytes().len() > 8192 {
            return Break(None);
        }
        t.insert(
            String::from_utf8_lossy(name).into_owned(),
            value.decode_utf8_lossy().into_owned(),
        );
        Continue(())
    }
    fn begin_movetext(&mut self, mut tags: Tags) -> ControlFlow<Self::Output, Game> {
        if let Some(v) = tags.get("Variant") {
            if !matches!(
                v.to_ascii_lowercase().as_str(),
                "standard" | "chess" | "normal" | "from position" | "classical" | ""
            ) {
                return Break(None);
            }
        }
        let b = if let Some(s) = tags.get("FEN") {
            let Ok(b) = position(s) else {
                return Break(None);
            };
            b
        } else {
            Chess::default()
        };
        for (k, v) in [("White", "?"), ("Black", "?"), ("Result", "*")] {
            tags.entry(k.into()).or_insert(v.into());
        }
        Continue(Game {
            tags,
            rows: vec![json!({"fen":fen(&b),"uci":"","san":"","ply":0})],
            eco: String::new(),
            opening: "Unclassified opening".into(),
            text: String::new(),
            board: b,
        })
    }
    fn san(&mut self, g: &mut Game, s: SanPlus) -> ControlFlow<Self::Output> {
        let ply = g.rows.len();
        if ply > 4096 {
            return Break(None);
        }
        let b = &mut g.board;
        let Ok(m) = s.san.to_move(b) else {
            return Break(None);
        };
        let white = b.turn().is_white();
        let number = b.fullmoves().get();
        let san = SanPlus::from_move_and_play_unchecked(b, m).to_string();
        let f = fen(b);
        if ply <= 40 {
            if let Some([eco, title]) = BOOK.get(key(&f)) {
                g.eco = eco.clone();
                g.opening = title.clone();
            }
        }
        if white {
            g.text.push_str(&format!("{number}. "))
        } else if ply == 1 {
            g.text.push_str(&format!("{number}... "))
        }
        g.text.push_str(&san);
        g.text.push(' ');
        g.rows.push(json!({"ply":ply,"san":san,"uci":uci(m),"fen":f,"white":white,"number":number,"clock":null}));
        Continue(())
    }
    fn comment(&mut self, g: &mut Game, comment: RawComment<'_>) -> ControlFlow<Self::Output> {
        let text = String::from_utf8_lossy(comment.as_bytes());
        if g.text.len() + text.len() < 1024 * 1024 {
            g.text.push_str(&format!("{{{text}}} "));
        }
        if let Some((_, tail)) = text.split_once("[%clk ") {
            let parts: Vec<_> = tail
                .split(']')
                .next()
                .unwrap_or("")
                .split(':')
                .filter_map(|p| p.parse::<f64>().ok())
                .collect();
            if let [h, m, s] = parts.as_slice() {
                if g.rows.len() > 1 {
                    g.rows.last_mut().unwrap()["clock"] = json!(3600. * h + 60. * m + s);
                }
            }
        }
        Continue(())
    }
    fn outcome(&mut self, g: &mut Game, o: Outcome) -> ControlFlow<Self::Output> {
        if g.tag("Result") == "*" {
            g.tags.insert("Result".into(), o.to_string());
        }
        Continue(())
    }
    fn end_game(&mut self, g: Game) -> Self::Output {
        (g.rows.len() > 1).then_some(g)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replay_and_validate() {
        let mut r=pgn_reader::Reader::new(&b"[White \"A\"]\n\n1.e4 {[%clk 0:01:12.5]} e5 (1... d5) 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O 1-0\n\n1. e5 *"[..]);
        let g = r.read_game(&mut Parser).unwrap().unwrap().unwrap();
        assert_eq!(g.rows[1]["clock"], 72.5);
        assert_eq!(g.rows[9]["uci"], "e1g1");
        assert_eq!(g.tag("Result"), "1-0");
        assert!(r.read_game(&mut Parser).unwrap().unwrap().is_none());
    }
}
