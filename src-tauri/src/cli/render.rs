use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use unicode_width::UnicodeWidthChar;

// Obsidian Matte palette (R=G=B neutrals + single #29ADEF accent + semantic diff colors)
pub const BG_BASE: Color = Color::Rgb(0x11, 0x11, 0x11);
pub const BG_PANEL: Color = Color::Rgb(0x15, 0x15, 0x15);
pub const BG_MODAL: Color = Color::Rgb(0x19, 0x19, 0x19);
pub const BG_ELEVATED: Color = Color::Rgb(0x23, 0x23, 0x23);
pub const BORDER_DEFAULT: Color = Color::Rgb(0x26, 0x26, 0x26);
pub const BORDER_SUBTLE: Color = Color::Rgb(0x3A, 0x3A, 0x3A);
pub const FG_PRIMARY: Color = Color::Rgb(0xE8, 0xE8, 0xE8);
pub const FG_BODY: Color = Color::Rgb(0xC8, 0xC8, 0xC8);
pub const FG_MUTED: Color = Color::Rgb(0xA3, 0xA3, 0xA3);
pub const FG_DIM: Color = Color::Rgb(0x66, 0x66, 0x66);
pub const ACCENT_BLUE: Color = Color::Rgb(0x29, 0xAD, 0xEF);
pub const COLOR_OK: Color = Color::Rgb(0x34, 0xD3, 0x99);
pub const COLOR_WARN: Color = Color::Rgb(0xFB, 0xBF, 0x24);
pub const COLOR_ERR: Color = Color::Rgb(0xFF, 0x5A, 0x1F);

/// Wraps a sequence of styled spans into terminal lines fitting `max_width` cells cleanly across Unicode/Cyrillic text.
pub fn wrap_spans(spans: Vec<Span<'static>>, max_width: usize) -> Vec<Line<'static>> {
    if max_width == 0 {
        return vec![Line::from(spans)];
    }
    let mut lines: Vec<Line<'static>> = Vec::new();
    let mut cur_spans: Vec<Span<'static>> = Vec::new();
    let mut cur_width: usize = 0;

    for span in spans {
        let style = span.style;
        let mut seg = String::new();
        for ch in span.content.chars() {
            if ch == '\n' {
                if !seg.is_empty() {
                    cur_spans.push(Span::styled(std::mem::take(&mut seg), style));
                }
                lines.push(Line::from(std::mem::take(&mut cur_spans)));
                cur_width = 0;
                continue;
            }
            let ch_w = UnicodeWidthChar::width(ch).unwrap_or(0).max(1);
            if cur_width + ch_w > max_width && (cur_width > 0 || !seg.is_empty()) {
                if !seg.is_empty() {
                    cur_spans.push(Span::styled(std::mem::take(&mut seg), style));
                }
                lines.push(Line::from(std::mem::take(&mut cur_spans)));
                cur_width = 0;
            }
            seg.push(ch);
            cur_width += ch_w;
        }
        if !seg.is_empty() {
            cur_spans.push(Span::styled(seg, style));
        }
    }

    if !cur_spans.is_empty() || lines.is_empty() {
        lines.push(Line::from(cur_spans));
    }
    lines
}

fn parse_inline_markdown(text: &str, base_style: Style) -> Vec<Span<'static>> {
    let mut spans = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    let mut buf = String::new();

    while i < chars.len() {
        if chars[i] == '`' {
            let mut j = i + 1;
            while j < chars.len() && chars[j] != '`' {
                j += 1;
            }
            if j < chars.len() {
                if !buf.is_empty() {
                    spans.push(Span::styled(std::mem::take(&mut buf), base_style));
                }
                let code: String = chars[i + 1..j].iter().collect();
                spans.push(Span::styled(
                    code,
                    Style::default()
                        .fg(ACCENT_BLUE)
                        .bg(BG_ELEVATED),
                ));
                i = j + 1;
                continue;
            }
        }
        if i + 1 < chars.len() && chars[i] == '*' && chars[i + 1] == '*' {
            let mut j = i + 2;
            while j + 1 < chars.len() && !(chars[j] == '*' && chars[j + 1] == '*') {
                j += 1;
            }
            if j + 1 < chars.len() {
                if !buf.is_empty() {
                    spans.push(Span::styled(std::mem::take(&mut buf), base_style));
                }
                let bold_text: String = chars[i + 2..j].iter().collect();
                spans.push(Span::styled(
                    bold_text,
                    base_style.fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
                ));
                i = j + 2;
                continue;
            }
        }
        buf.push(chars[i]);
        i += 1;
    }

    if !buf.is_empty() {
        spans.push(Span::styled(buf, base_style));
    }
    if spans.is_empty() {
        spans.push(Span::styled("", base_style));
    }
    spans
}

/// Renders Markdown (including fenced code blocks and unified diffs) wrapped cleanly to `width` columns.
pub fn render_markdown_lines(text: &str, width: usize) -> Vec<Line<'static>> {
    let mut out = Vec::new();
    let mut in_code_fence = false;
    let mut code_lang = String::new();
    let content_width = width.saturating_sub(2).max(10);

    for raw_line in text.lines() {
        let trimmed = raw_line.trim_start();
        if trimmed.starts_with("```") {
            if !in_code_fence {
                in_code_fence = true;
                code_lang = trimmed.trim_start_matches('`').trim().to_ascii_lowercase();
                let header = if code_lang.is_empty() {
                    "  --- code ---".to_string()
                } else {
                    format!("  --- {code_lang} ---")
                };
                out.extend(wrap_spans(
                    vec![Span::styled(header, Style::default().fg(FG_DIM))],
                    width,
                ));
            } else {
                in_code_fence = false;
                code_lang.clear();
                out.extend(wrap_spans(
                    vec![Span::styled("  ------------", Style::default().fg(FG_DIM))],
                    width,
                ));
            }
            continue;
        }

        if in_code_fence {
            let line_style = if code_lang == "diff" || raw_line.starts_with("@@ ") {
                style_diff_or_code_line(raw_line)
            } else if raw_line.starts_with('+') && !raw_line.starts_with("+++") && code_lang.is_empty() {
                Style::default().fg(FG_BODY).bg(BG_PANEL)
            } else {
                Style::default().fg(FG_BODY).bg(BG_PANEL)
            };
            let prefixed = vec![
                Span::styled("  ", Style::default()),
                Span::styled(raw_line.to_string(), line_style),
            ];
            out.extend(wrap_spans(prefixed, width));
            continue;
        }

        if let Some(rest) = raw_line.strip_prefix("### ") {
            let mut spans = vec![Span::styled("  ", Style::default())];
            spans.extend(parse_inline_markdown(
                rest,
                Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD),
            ));
            out.extend(wrap_spans(spans, width));
        } else if let Some(rest) = raw_line.strip_prefix("## ") {
            let mut spans = vec![Span::styled("  ", Style::default())];
            spans.extend(parse_inline_markdown(
                rest,
                Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
            ));
            out.extend(wrap_spans(spans, width));
        } else if let Some(rest) = raw_line.strip_prefix("# ") {
            let mut spans = vec![Span::styled("  ", Style::default())];
            spans.extend(parse_inline_markdown(
                rest,
                Style::default()
                    .fg(ACCENT_BLUE)
                    .add_modifier(Modifier::BOLD | Modifier::UNDERLINED),
            ));
            out.extend(wrap_spans(spans, width));
        } else if trimmed.starts_with("- ") || trimmed.starts_with("* ") {
            let body = trimmed[2..].to_string();
            let mut spans = vec![Span::styled("  • ", Style::default().fg(ACCENT_BLUE))];
            spans.extend(parse_inline_markdown(&body, Style::default().fg(FG_BODY)));
            out.extend(wrap_spans(spans, width));
        } else if raw_line.starts_with("diff --git")
            || raw_line.starts_with("@@ ")
            || raw_line.starts_with("+++ ")
            || raw_line.starts_with("--- ")
        {
            out.extend(wrap_spans(
                vec![
                    Span::styled("  ", Style::default()),
                    Span::styled(raw_line.to_string(), style_diff_or_code_line(raw_line)),
                ],
                width,
            ));
        } else {
            let mut spans = vec![Span::styled("  ", Style::default())];
            spans.extend(parse_inline_markdown(
                raw_line,
                Style::default().fg(FG_BODY),
            ));
            out.extend(wrap_spans(spans, content_width + 2));
        }
    }

    if text.ends_with('\n') && out.is_empty() {
        out.push(Line::from(""));
    }
    out
}

pub fn style_diff_or_code_line(line: &str) -> Style {
    if line.starts_with("+++ ") || line.starts_with("--- ") || line.starts_with("diff --git") {
        Style::default().fg(FG_MUTED).add_modifier(Modifier::BOLD)
    } else if line.starts_with("@@ ") {
        Style::default().fg(ACCENT_BLUE)
    } else if line.starts_with('+') {
        Style::default().fg(COLOR_OK)
    } else if line.starts_with('-') {
        Style::default().fg(COLOR_ERR)
    } else {
        Style::default().fg(FG_BODY).bg(BG_PANEL)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_cyrillic_markdown_inline_and_diffs_without_panicking() {
        let md = "# Заголовок\nПривет **мир** и `cargo test`\n\n```diff\n@@ -1,2 +1,2 @@\n-old\n+new\n```\n";
        let lines = render_markdown_lines(md, 24);
        assert!(lines.len() >= 6);
        let plus_line = lines
            .iter()
            .find(|l| l.spans.iter().any(|s| s.content.contains("+new")))
            .expect("diff +new line present");
        let plus_span = plus_line
            .spans
            .iter()
            .find(|s| s.content.contains("+new"))
            .unwrap();
        assert_eq!(plus_span.style.fg, Some(COLOR_OK));
    }

    #[test]
    fn wrap_spans_respects_unicode_widths() {
        let wrapped = wrap_spans(
            vec![Span::raw("АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩ".to_string())],
            10,
        );
        assert!(wrapped.len() >= 3);
        for line in &wrapped {
            let text: String = line.spans.iter().map(|s| s.content.as_ref()).collect();
            assert!(text.chars().count() <= 10);
        }
    }
}
