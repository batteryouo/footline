# Footline

Footline estimates a vanishing point from pitch markings in a match still and draws an offside reference line through a selected position. Rust fits the geometry and clips the reference line to the image. The image stays in the browser. The local service receives only its dimensions and the marked coordinates.

## Run locally

Use a Rust toolchain that supports the 2024 edition. Run this command from the project directory.

```sh
cargo run
```

Keep the terminal running and open [Footline](http://127.0.0.1:7878/). If port 7878 is in use, run `cargo run -- 7879` and open the address printed in the terminal.

## Use Footline

1. Open a match screenshot or drop it onto the canvas.
2. Pick two well-separated points on each of at least two distinct pitch markings that run parallel to the goal line, such as the halfway line and the front edge of the penalty area. Wider spacing between endpoints reduces the effect of click errors.
3. Footline automatically marks the fitted vanishing point. Dashed green extensions follow the angle of each marked line so you can see how closely it approaches the fitted point. The canvas expands when the point falls outside the original image.
4. Select the offside-line tool and click the pitch position the line should pass through. The yellow line continues as a dashed segment to a vanishing point outside the image. Click another position to move the line, or remove individual pitch markings to recalculate the fit.
5. Use the wheel or toolbar to zoom. Hold Space or the middle mouse button and drag to pan. On an expanded canvas, use the original-image button to fit the image or click the zoom percentage to fit the full canvas. Press Esc to cancel a reference line in progress.

Parallel lines on the pitch share a vanishing point in the image. Reference lines that are parallel in the image produce a vanishing point at infinity. For a body part above the pitch, estimate its vertical projection onto the playing surface before marking its position. Click accuracy and lens distortion affect the result.

Run `cargo test` to check off-image vanishing points, parallel directions, coincident lines, and clipping.
