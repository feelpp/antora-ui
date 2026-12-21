#set page(width: 11cm, height: auto, margin: 8mm)
#block(width: 100%)[
  Signal
  #align(center, box(width: 208pt, height: 136pt, {
    let point(t, u) = (14pt + t * 90pt, 112pt - u * 32pt)
    let segment(a, b, pen) = place(top + left, line(start: a, end: b, stroke: pen))
    segment(point(0, 3.25), point(0, 0), gray)
    segment(point(0, 0), point(2, 0), gray)
    let data = ((0, 1), (1, 3), (2, 2))
    for k in range(1, data.len()) {
      segment(point(..data.at(k - 1)), point(..data.at(k)), 1.5pt + teal)
    }
    for (t, u) in data {
      let (x, y) = point(t, u)
      place(top + left, dx: x - 3pt, dy: y - 3pt, circle(radius: 3pt, fill: teal))
      place(top + left, dx: x - 3pt, dy: 118pt, str(t))
    }
    for u in range(4) {
      place(top + left, dy: point(0, u).at(1) - 4pt, str(u))
    }
  }))
  #align(center)[Time (s)]
]
