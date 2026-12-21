//! De woordsplitser (BPE) van CLIP, voor de tekstopdracht bij generatief vullen.
//! Werkt met vocab.json en merges.txt zoals die bij Stable Diffusion horen.

use anyhow::{Result, anyhow};
use std::collections::HashMap;
use std::path::Path;

pub const BOS: i64 = 49406;
pub const EOS: i64 = 49407;
pub const LEN: usize = 77;

pub struct Tokenizer {
    vocab: HashMap<String, i64>,
    ranks: HashMap<(String, String), usize>,
    byte_char: [char; 256],
}

/// De vaste afbeelding van bytes op zichtbare tekens (zoals GPT-2/CLIP).
fn bytes_to_unicode() -> [char; 256] {
    let mut bs: Vec<u32> = (b'!' as u32..=b'~' as u32)
        .chain(0xA1..=0xAC)
        .chain(0xAE..=0xFF)
        .collect();
    let mut cs = bs.clone();
    let mut n = 0;
    for b in 0..256u32 {
        if !bs.contains(&b) {
            bs.push(b);
            cs.push(256 + n);
            n += 1;
        }
    }
    let mut out = ['\0'; 256];
    for (b, c) in bs.iter().zip(cs) {
        out[*b as usize] = char::from_u32(c).unwrap_or('?');
    }
    out
}

impl Tokenizer {
    pub fn load(dir: &Path) -> Result<Tokenizer> {
        let vocab: HashMap<String, i64> =
            serde_json::from_slice(&std::fs::read(dir.join("vocab.json"))?)?;
        let merges = std::fs::read_to_string(dir.join("merges.txt"))?;
        let mut ranks = HashMap::new();
        for (i, line) in merges.lines().skip(1).enumerate() {
            let mut it = line.split(' ');
            if let (Some(a), Some(b)) = (it.next(), it.next()) {
                ranks.insert((a.to_string(), b.to_string()), i);
            }
        }
        if vocab.is_empty() || ranks.is_empty() {
            return Err(anyhow!("woordenlijst van het tekstmodel is leeg"));
        }
        Ok(Tokenizer {
            vocab,
            ranks,
            byte_char: bytes_to_unicode(),
        })
    }

    fn bpe(&self, word: &str) -> Vec<String> {
        let chars: Vec<char> = word.chars().collect();
        let mut parts: Vec<String> = chars.iter().map(|c| c.to_string()).collect();
        if let Some(last) = parts.last_mut() {
            last.push_str("</w>");
        }
        loop {
            let mut best: Option<(usize, usize)> = None;
            for i in 0..parts.len().saturating_sub(1) {
                if let Some(&r) = self.ranks.get(&(parts[i].clone(), parts[i + 1].clone()))
                    && best.is_none_or(|(br, _)| r < br)
                {
                    best = Some((r, i));
                }
            }
            let Some((_, i)) = best else { break };
            let merged = format!("{}{}", parts[i], parts[i + 1]);
            parts.splice(i..i + 2, [merged]);
        }
        parts
    }

    /// Tekst → 77 token-id's (begin, woorden, einde, aangevuld met het eindteken).
    pub fn encode(&self, text: &str) -> Vec<i64> {
        let mut ids = vec![BOS];
        let clean: String = text
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        for word in pre_tokenize(&clean) {
            let mapped: String = word.bytes().map(|b| self.byte_char[b as usize]).collect();
            for p in self.bpe(&mapped) {
                if let Some(&id) = self.vocab.get(&p) {
                    ids.push(id);
                }
            }
        }
        ids.truncate(LEN - 1);
        ids.push(EOS);
        ids.resize(LEN, EOS);
        ids
    }
}

/// Splitst zoals het patroon van CLIP: samentrekkingen, letters, losse cijfers, overige tekens.
fn pre_tokenize(s: &str) -> Vec<String> {
    let cs: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < cs.len() {
        let c = cs[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '\'' {
            let rest: String = cs[i + 1..cs.len().min(i + 3)].iter().collect();
            if let Some(suf) = ["re", "ve", "ll", "s", "t", "m", "d"]
                .iter()
                .find(|x| rest.starts_with(*x))
            {
                out.push(format!("'{suf}"));
                i += 1 + suf.len();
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
            while i < cs.len()
                && !cs[i].is_whitespace()
                && !cs[i].is_alphabetic()
                && !cs[i].is_numeric()
            {
                i += 1;
            }
        }
        out.push(cs[start..i].iter().collect());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn splitsen() {
        assert_eq!(
            pre_tokenize("a red car's 2 wheels!!"),
            vec!["a", "red", "car", "'s", "2", "wheels", "!!"]
        );
    }
}
