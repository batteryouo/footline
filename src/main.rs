mod geometry;

use geometry::{ImageSize, Point, Segment};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::time::Duration;

const MAX_HEADERS: u64 = 8 * 1024;
const MAX_BODY: usize = 256 * 1024;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = std::env::args()
        .nth(1)
        .map_or(Ok(7878), |argument| argument.parse::<u16>())?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
    println!("Footline: http://{}", listener.local_addr()?);
    for connection in listener.incoming() {
        match connection {
            Ok(stream) => {
                std::thread::spawn(move || {
                    let _ = serve(stream);
                });
            }
            Err(error) => eprintln!("Connection failed: {error}"),
        }
    }
    Ok(())
}

fn serve(mut stream: TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut request = BufReader::new(&mut stream);
    let mut headers = (&mut request).take(MAX_HEADERS);
    let mut first_line = String::new();
    if headers.read_line(&mut first_line)? == 0 {
        return Ok(());
    }
    let mut parts = first_line.split_whitespace();
    let route = (parts.next(), parts.next());
    let mut content_length = None;
    loop {
        let mut line = String::new();
        if headers.read_line(&mut line)? == 0 {
            return respond(
                &mut stream,
                "400 Bad Request",
                "text/plain",
                "Invalid headers",
            );
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((_, value)) = line
            .split_once(':')
            .filter(|(name, _)| name.eq_ignore_ascii_case("Content-Length"))
        {
            content_length = value.trim().parse::<usize>().ok();
        }
    }

    let (content_type, content) = match route {
        (Some("GET"), Some("/")) => ("text/html", include_str!("../web/index.html")),
        (Some("GET"), Some("/style.css")) => ("text/css", include_str!("../web/style.css")),
        (Some("GET"), Some("/app.js")) => ("text/javascript", include_str!("../web/app.js")),
        (Some("GET"), Some("/favicon.ico")) => {
            return respond(&mut stream, "204 No Content", "text/plain", "");
        }
        (Some("POST"), Some("/api/geometry")) => {
            let Some(length) = content_length.filter(|&length| length <= MAX_BODY) else {
                return respond(
                    &mut stream,
                    "400 Bad Request",
                    "text/plain",
                    "Invalid body length",
                );
            };
            let mut body = vec![0; length];
            request.read_exact(&mut body)?;
            return match std::str::from_utf8(&body).ok().and_then(calculate) {
                Some(json) => respond(&mut stream, "200 OK", "application/json", &json),
                None => respond(
                    &mut stream,
                    "400 Bad Request",
                    "text/plain",
                    "Invalid coordinates",
                ),
            };
        }
        _ => return respond(&mut stream, "404 Not Found", "text/plain", "Not found"),
    };
    respond(&mut stream, "200 OK", content_type, content)
}

fn respond(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) -> io::Result<()> {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",
        body.len(),
    )?;
    stream.write_all(body.as_bytes())
}

// The body contains width, height, the number of references, four coordinates
// per reference, and optionally two coordinates for the anchor.
fn calculate(body: &str) -> Option<String> {
    let mut tokens = body.split_whitespace();
    let size = ImageSize {
        width: tokens.next()?.parse::<u32>().ok()?.into(),
        height: tokens.next()?.parse::<u32>().ok()?.into(),
    };
    let count: usize = tokens.next()?.parse().ok()?;
    if size.width == 0.0 || size.height == 0.0 || count > body.len() / 7 {
        return None;
    }

    let read_point = |x: &str, y: &str| {
        let point = Point {
            x: x.parse().ok()?,
            y: y.parse().ok()?,
        };
        size.contains(point).then_some(point)
    };
    let mut references = Vec::with_capacity(count);
    for _ in 0..count {
        let start = read_point(tokens.next()?, tokens.next()?)?;
        let end = read_point(tokens.next()?, tokens.next()?)?;
        if start.x == end.x && start.y == end.y {
            return None;
        }
        references.push(Segment { start, end });
    }
    let anchor = match tokens.next() {
        Some(x) => Some(read_point(x, tokens.next()?)?),
        None => None,
    };
    if tokens.next().is_some() {
        return None;
    }
    if references.len() < 2 {
        return Some(r#"{"state":"insufficient"}"#.into());
    }
    let Some(fitted) = geometry::fit(size, &references) else {
        return Some(r#"{"state":"ambiguous"}"#.into());
    };
    let position = fitted.position(size);
    let state = if position.is_some() {
        "finite"
    } else {
        "infinite"
    };
    let point = position.map_or_else(|| "null".into(), point_json);
    let line = anchor
        .and_then(|anchor| fitted.line_through(size, anchor))
        .map_or_else(
            || "null".into(),
            |line| format!("[{},{}]", point_json(line.start), point_json(line.end)),
        );
    Some(format!(
        r#"{{"state":"{state}","point":{point},"line":{line}}}"#
    ))
}

fn point_json(point: Point) -> String {
    format!("[{},{}]", point.x, point.y)
}
