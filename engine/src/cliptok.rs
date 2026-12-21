//! CLIP-tokenizer (BPE op bytes, zoals in tokenizer.json van CLIPSeg). Klein en zonder regex-crate.

use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::path::Path;

pub struct ClipTok {
    vocab: HashMap<String, i64>,
    ranks: HashMap<(String, String), usize>,
    byte_enc: [char; 256],
}

fn bytes_to_unicode() -> [char; 256] {
    let mut bs: Vec<u32> = (b'!' as u32..=b'~' as u32).chain(0xA1..=0xAC).chain(0xAE..=0xFF).collect();
    let mut cs = bs.clone();
    let mut n = 0;
    for b in 0..256u32 {
        if !bs.contains(&b) {
            bs.push(b);
            cs.push(256 + n);
            n += 1;
        }
    }
    let mut out = [' '; 256];
    for (b, c) in bs.iter().zip(cs) {
        out[*b as usize] = char::from_u32(c).unwrap();
    }
    out
}

impl ClipTok {
    pub fn load(path: &Path) -> Result<Self> {
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(path)?)?;
        let m = &v["model"];
        let vocab: HashMap<String, i64> = m["vocab"].as_object().ok_or_else(|| anyhow!("tokenizer zonder woordenlijst"))?.iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0))).collect();
        let mut ranks = HashMap::new();
        for (i, e) in m["merges"].as_array().ok_or_else(|| anyhow!("tokenizer zonder merges"))?.iter().enumerate() {
            let (a, b) = match e {
                serde_json::Value::String(s) => {
                    let mut it = s.splitn(2, ' ');
                    (it.next().unwrap_or("").to_string(), it.next().unwrap_or("").to_string())
                }
                serde_json::Value::Array(p) if p.len() == 2 => (p[0].as_str().unwrap_or("").to_string(), p[1].as_str().unwrap_or("").to_string()),
                _ => continue,
            };
            ranks.insert((a, b), i);
        }
        Ok(Self { vocab, ranks, byte_enc: bytes_to_unicode() })
    }

    /// Splitst zoals CLIP: samentrekkingen, letterreeksen, losse cijfers, overige tekens.
    fn words(text: &str) -> Vec<String> {
        let t: String = text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        let cs: Vec<char> = t.chars().collect();
        let mut out = Vec::new();
        let mut i = 0;
        while i < cs.len() {
            let c = cs[i];
            if c.is_whitespace() {
                i += 1;
                continue;
            }
            if c == '\'' {
                let rest: String = cs[i..].iter().take(3).collect();
                if let Some(s) = ["'re", "'ve", "'ll", "'s", "'t", "'m", "'d"].iter().find(|s| rest.starts_with(**s)) {
                    out.push(s.to_string());
                    i += s.chars().count();
                    continue;
                }
            }
            let start = i;
            if c.is_alphabetic() {
                while i < cs.len() && cs[i].is_alphabetic() {
                    i += 1;
                }
            } else if c.is_numeric() {
                i += 1;
            } else {
                while i < cs.len() && !cs[i].is_whitespace() && !cs[i].is_alphanumeric() {
                    i += 1;
                }
            }
            out.push(cs[start..i].iter().collect());
        }
        out
    }

    fn bpe(&self, word: &str) -> Vec<String> {
        let mut parts: Vec<String> = word.chars().map(|c| c.to_string()).collect();
        if let Some(l) = parts.last_mut() {
            l.push_str("</w>");
        }
        loop {
            let best = (0..parts.len().saturating_sub(1)).filter_map(|i| self.ranks.get(&(parts[i].clone(), parts[i + 1].clone())).map(|r| (*r, i))).min();
            let Some((_, i)) = best else { break };
            let merged = format!("{}{}", parts[i], parts[i + 1]);
            parts.splice(i..i + 2, [merged]);
        }
        parts
    }

    /// Token-ids met begin- en eindteken.
    pub fn encode(&self, text: &str) -> Vec<i64> {
        let mut ids = vec![49406];
        for w in Self::words(text) {
            let enc: String = w.bytes().map(|b| self.byte_enc[b as usize]).collect();
            for p in self.bpe(&enc) {
                if let Some(id) = self.vocab.get(&p) {
                    ids.push(*id);
                }
            }
        }
        ids.truncate(76);
        ids.push(49407);
        ids
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn woorden_splitsen() {
        assert_eq!(super::ClipTok::words("A red  car's wheel, 2x!"), vec!["a", "red", "car", "'s", "wheel", ",", "2", "x", "!"]);
    }
}
#[cfg(test)]
mod echt {
    #[test]
    #[ignore]
    fn zoals_referentie() {
        let t = super::ClipTok::load(std::path::Path::new("/mnt/user-data/uploads/Downloads/YeluStudio-installatie/_modellen/clipseg/tokenizer.json")).unwrap();
        for s in ["a red car", "frozen lake", "person", "license plate", "car's wheel"] {
            println!("{s} {:?}", t.encode(s));
        }
    }
}
