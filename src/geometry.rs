#[derive(Clone, Copy, Debug)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Segment {
    pub start: Point,
    pub end: Point,
}

#[derive(Clone, Copy)]
pub struct ImageSize {
    pub width: f64,
    pub height: f64,
}

impl ImageSize {
    pub fn contains(self, point: Point) -> bool {
        (0.0..=self.width).contains(&point.x) && (0.0..=self.height).contains(&point.y)
    }

    fn normalize(self, point: Point) -> Point {
        let scale = self.width.hypot(self.height);
        Point {
            x: (point.x - self.width / 2.0) / scale,
            y: (point.y - self.height / 2.0) / scale,
        }
    }
}

pub struct VanishingPoint {
    // Homogeneous coordinates in the normalized image. w = 0 is a direction.
    x: f64,
    y: f64,
    w: f64,
}

impl VanishingPoint {
    pub fn position(&self, size: ImageSize) -> Option<Point> {
        if self.w == 0.0 {
            return None;
        }
        let scale = size.width.hypot(size.height);
        Some(Point {
            x: self.x / self.w * scale + size.width / 2.0,
            y: self.y / self.w * scale + size.height / 2.0,
        })
    }

    pub fn line_through(&self, size: ImageSize, anchor: Point) -> Option<Segment> {
        let normalized = size.normalize(anchor);
        let dx = self.x - normalized.x * self.w;
        let dy = self.y - normalized.y * self.w;
        let length = dx.hypot(dy);
        if length <= 1e-10 {
            return None;
        }
        clip_line(size, anchor, dx / length, dy / length)
    }
}

pub fn fit(size: ImageSize, references: &[Segment]) -> Option<VanishingPoint> {
    if references.len() < 2 {
        return None;
    }

    // Solve min ||L v||² with ||v|| = 1. Each row of L is an image line whose
    // first two coefficients have unit length, giving each reference equal weight.
    let mut normal = [[0.0; 3]; 3];
    for segment in references {
        let start = size.normalize(segment.start);
        let end = size.normalize(segment.end);
        let dx = end.x - start.x;
        let dy = end.y - start.y;
        let length = dx.hypot(dy);
        if length <= f64::EPSILON {
            return None;
        }
        let a = -dy / length;
        let b = dx / length;
        let line = [a, b, -a * start.x - b * start.y];
        for (row, &coefficient) in normal.iter_mut().zip(&line) {
            for (value, &other) in row.iter_mut().zip(&line) {
                *value += coefficient * other;
            }
        }
    }

    let (values, vectors) = eigensystem(normal);
    let mut order = [0, 1, 2];
    order.sort_by(|&a, &b| values[a].total_cmp(&values[b]));
    let [least, next, greatest] = order;
    // Coincident lines or an indistinguishable pair of smallest eigenvalues
    // leave the fit without a unique vanishing point.
    if values[next] - values[least] <= values[greatest] * 1e-10 {
        return None;
    }
    let [x, y, w] = vectors.map(|row| row[least]);
    Some(VanishingPoint {
        x,
        y,
        w: if w.abs() <= 1e-8 { 0.0 } else { w },
    })
}

fn clip_line(size: ImageSize, anchor: Point, dx: f64, dy: f64) -> Option<Segment> {
    let mut lower = f64::NEG_INFINITY;
    let mut upper = f64::INFINITY;
    for (coordinate, direction, bound) in [(anchor.x, dx, size.width), (anchor.y, dy, size.height)]
    {
        if direction.abs() <= f64::EPSILON {
            continue;
        }
        let first = -coordinate / direction;
        let last = (bound - coordinate) / direction;
        lower = lower.max(first.min(last));
        upper = upper.min(first.max(last));
    }
    if lower >= upper {
        return None;
    }
    let at = |t: f64| Point {
        x: (anchor.x + t * dx).clamp(0.0, size.width),
        y: (anchor.y + t * dy).clamp(0.0, size.height),
    };
    Some(Segment {
        start: at(lower),
        end: at(upper),
    })
}

// Jacobi rotations diagonalize a real symmetric 3x3 matrix. The columns of
// vectors accumulate the corresponding unit eigenvectors.
fn eigensystem(mut matrix: [[f64; 3]; 3]) -> ([f64; 3], [[f64; 3]; 3]) {
    let mut vectors = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let tolerance = (matrix[0][0] + matrix[1][1] + matrix[2][2]) * 1e-14;
    for _ in 0..32 {
        let (p, q) = [(0, 1), (0, 2), (1, 2)]
            .into_iter()
            .max_by(|&(a, b), &(c, d)| matrix[a][b].abs().total_cmp(&matrix[c][d].abs()))
            .expect("three off-diagonal pairs");
        let (pp, pq, qq) = (matrix[p][p], matrix[p][q], matrix[q][q]);
        if pq.abs() <= tolerance {
            break;
        }
        let angle = 0.5 * (2.0 * pq).atan2(qq - pp);
        let (s, c) = angle.sin_cos();
        let rotate = |left, right| (c * left - s * right, s * left + c * right);
        let r = 3 - p - q;
        let (rp, rq) = rotate(matrix[r][p], matrix[r][q]);
        matrix[r][p] = rp;
        matrix[p][r] = rp;
        matrix[r][q] = rq;
        matrix[q][r] = rq;
        matrix[p][p] = c * c * pp - 2.0 * c * s * pq + s * s * qq;
        matrix[q][q] = s * s * pp + 2.0 * c * s * pq + c * c * qq;
        matrix[p][q] = 0.0;
        matrix[q][p] = 0.0;
        for row in &mut vectors {
            (row[p], row[q]) = rotate(row[p], row[q]);
        }
    }
    ([matrix[0][0], matrix[1][1], matrix[2][2]], vectors)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIZE: ImageSize = ImageSize {
        width: 1000.0,
        height: 600.0,
    };

    fn point(x: f64, y: f64) -> Point {
        Point { x, y }
    }

    fn segment(start: (f64, f64), end: (f64, f64)) -> Segment {
        Segment {
            start: point(start.0, start.1),
            end: point(end.0, end.1),
        }
    }

    #[test]
    fn fits_noisy_references_and_clips_a_line_through_the_anchor() {
        let references = [
            segment((0.0, 520.0), (500.0, 345.0)),
            segment((0.0, 420.0), (500.0, 287.0)),
            segment((0.0, 320.0), (500.0, 227.0)),
        ];
        let fitted = fit(SIZE, &references).unwrap();
        let position = fitted.position(SIZE).unwrap();
        assert!((position.x - 1200.0).abs() < 20.0, "{position:?}");
        assert!((position.y - 100.0).abs() < 10.0, "{position:?}");

        let anchor = point(420.0, 420.0);
        let line = fitted.line_through(SIZE, anchor).unwrap();
        assert!(SIZE.contains(line.start) && SIZE.contains(line.end));
        for point in [line.start, line.end] {
            let cross = (point.x - anchor.x) * (position.y - anchor.y)
                - (point.y - anchor.y) * (position.x - anchor.x);
            assert!(cross.abs() < 1e-6);
        }
        assert!((line.start.x - line.end.x).abs() > 900.0);
    }

    #[test]
    fn parallel_references_produce_a_direction() {
        let references = [
            segment((200.0, 80.0), (200.0, 550.0)),
            segment((550.0, 40.0), (550.0, 580.0)),
        ];
        let fitted = fit(SIZE, &references).unwrap();
        assert!(fitted.position(SIZE).is_none());
        let line = fitted.line_through(SIZE, point(400.0, 300.0)).unwrap();
        assert!((line.start.x - 400.0).abs() < 1e-8);
        assert!((line.end.x - 400.0).abs() < 1e-8);
        assert_eq!((line.end.y - line.start.y).abs(), SIZE.height);
    }

    #[test]
    fn coincident_references_have_no_unique_fit() {
        let references = [
            segment((100.0, 100.0), (400.0, 250.0)),
            segment((600.0, 350.0), (800.0, 450.0)),
        ];
        assert!(fit(SIZE, &references[..1]).is_none());
        assert!(fit(SIZE, &references).is_none());
    }

    #[test]
    fn line_through_the_vanishing_point_is_undefined() {
        let references = [
            segment((500.0, 20.0), (500.0, 100.0)),
            segment((10.0, 300.0), (400.0, 300.0)),
        ];
        let fitted = fit(SIZE, &references).unwrap();
        let position = fitted.position(SIZE).unwrap();
        assert!((position.x - 500.0).abs() < 1e-8);
        assert!((position.y - 300.0).abs() < 1e-8);
        assert!(fitted.line_through(SIZE, position).is_none());
    }
}
