import os
os.chdir(r"C:\Users\ak\Documents\agent-sandbox")

def rw(p, fn):
    s = open(p, encoding="utf-8", newline="").read()
    nl = "\r\n" if "\r\n" in s else "\n"
    t = fn(s, nl)
    assert t != s, p
    open(p, "w", encoding="utf-8", newline="").write(t)

def canvas(s, nl):
    J = lambda *lines: nl.join(lines)
    def rep(old, new):
        nonlocal s
        assert old in s, old[:70]
        s = s.replace(old, new)
    old_node = s[s.index("function GraphNode({ data }: NodeProps<Node<NodeData>>) {"):s.index("function GraphEdge(")]
    new_node = J(
        "function GraphNode({ data }: NodeProps<Node<NodeData>>) {",
        '  const [target, source] = data.dir === "LR" ? [Position.Left, Position.Right] : [Position.Top, Position.Bottom];',
        '  const handle = "!size-1 !min-h-0 !min-w-0 !border-0 !bg-transparent";',
        "  return (",
        "    <NodeBody {...data}>",
        '      <Handle type="target" position={target} className={handle} isConnectable={false} />',
        '      <Handle type="source" position={source} className={handle} isConnectable={false} />',
        "    </NodeBody>",
        "  );",
        "}",
        "",
        "/** The card itself: step = rounded card, decision = diamond, terminal = pill. `children` are the handles. */",
        "function NodeBody({ name, kind, state, pinned, children }: NodeData & { children?: React.ReactNode }) {",
        "  const tone = cn(",
        '    "transition-[opacity,border-color,background-color] duration-150 ease-(--viz-ease)",',
        '    state === "dim" && "opacity-35",',
        '    state === "focus" ? "border-foreground bg-card" : "border-line-strong bg-card",',
        '    pinned && "ring-foreground/25 ring-2"',
        "  );",
        "  return (",
        "    <div",
        '      className="group/node relative grid size-full cursor-pointer place-items-center outline-none"',
        "      data-graph-node={name}",
        "      data-graph-kind={kind}",
        "      title={name}",
        "    >",
        "      {children}",
        '      {kind === "decision" ? (',
        "        <>",
        '          <svg className={cn("absolute inset-0 size-full overflow-visible", state === "dim" && "opacity-35", "transition-opacity duration-150")} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>',
        "            <polygon",
        '              points="50,1 99,50 50,99 1,50"',
        '              vectorEffect="non-scaling-stroke"',
        '              fill="var(--card)"',
        '              stroke={state === "focus" ? "var(--foreground)" : "var(--line-strong)"}',
        "              strokeWidth={pinned ? 2 : 1}",
        '              strokeLinejoin="round"',
        "            />",
        "          </svg>",
        '          <span className={cn("text-foreground relative max-w-[62%] text-center text-meta leading-tight font-medium break-words", state === "dim" && "opacity-35")}>{name}</span>',
        "        </>",
        "      ) : (",
        "        <span",
        "          className={cn(",
        '            "text-foreground flex size-full items-center justify-center border px-3 text-meta font-medium shadow-e1",',
        '            kind === "terminal" ? "rounded-full" : "rounded-lg",',
        "            tone",
        "          )}",
        "        >",
        '          <span className="truncate">{name}</span>',
        "        </span>",
        "      )}",
        "    </div>",
        "  );",
        "}",
        "",
        "/**",
        " * The graph as a still picture (VizFigureContext, the render page a sandbox captures): the same",
        " * cards and smoothstep edges, placed straight from the dagre layout with no ReactFlow. ReactFlow",
        " * draws its edges only after a ResizeObserver has measured the nodes and fits the view after that,",
        " * and Moli (the sandbox browser) delivers those observations late or never, so a capture of the",
        " * live canvas had no edges or a stale zoom. Colours are tokens; the render page writes them back",
        " * as rgb() before the shot. `width` is the picture's column, for the zoom of a wide graph.",
        " */",
        "function GraphFigure({ dag, lay, width }: { dag: Dag; lay: ReturnType<typeof layout>; width: number }) {",
        "  const avail = Math.max(240, width - 56);",
        "  const zoom = Math.min(1, avail / Math.max(1, lay.width));",
        '  const tb = lay.dir === "TB";',
        "  const edges = dag.edges.map(([a, b], k) => {",
        "    const sp = lay.pos[a], ss = lay.sizes[a], tp = lay.pos[b], ts = lay.sizes[b];",
        "    const sourceX = tb ? sp.x + ss.w / 2 : sp.x + ss.w, sourceY = tb ? sp.y + ss.h : sp.y + ss.h / 2;",
        "    const targetX = tb ? tp.x + ts.w / 2 : tp.x, targetY = tb ? tp.y : tp.y + ts.h / 2;",
        "    const [path, lx, ly] = getSmoothStepPath({",
        "      sourceX,",
        "      sourceY,",
        "      targetX,",
        "      targetY,",
        "      sourcePosition: tb ? Position.Bottom : Position.Right,",
        "      targetPosition: tb ? Position.Top : Position.Left,",
        "      borderRadius: 10,",
        "    });",
        "    // An arrowhead at the target, pointing the way the last segment runs.",
        "    const head = tb ? `M${targetX} ${targetY} L${targetX - 4} ${targetY - 8} L${targetX + 4} ${targetY - 8} Z` : `M${targetX} ${targetY} L${targetX - 8} ${targetY - 4} L${targetX - 8} ${targetY + 4} Z`;",
        "    return { key: `${a}>${b}#${k}`, path, head, lx, ly, label: dag.labels?.[k] };",
        "  });",
        "  return (",
        '    <div className="relative" style={{ width: "100%", height: lay.height * zoom }}>',
        '      <div className="absolute top-0" style={{ left: `calc(50% - ${(lay.width * zoom) / 2}px)`, width: lay.width, height: lay.height, transform: `scale(${zoom})`, transformOrigin: "0 0" }}>',
        '        <svg className="absolute top-0 left-0 overflow-visible" width={lay.width} height={lay.height} viewBox={`0 0 ${lay.width} ${lay.height}`} aria-hidden>',
        "          {edges.map((e) => (",
        "            <g key={e.key} style={{ opacity: 0.7 }}>",
        '              <path d={e.path} fill="none" stroke="var(--muted-foreground)" strokeWidth={1.25} />',
        '              <path d={e.head} fill="var(--muted-foreground)" />',
        "            </g>",
        "          ))}",
        "        </svg>",
        "        {dag.nodes.map((name, i) => (",
        '          <div key={i} className="absolute" style={{ left: lay.pos[i].x, top: lay.pos[i].y, width: lay.sizes[i].w, height: lay.sizes[i].h }}>',
        '            <NodeBody name={name} kind={dag.kinds?.[i] ?? "step"} state="lit" pinned={false} dir={lay.dir} />',
        "          </div>",
        "        ))}",
        "        {edges.map(",
        "          (e) =>",
        "            e.label && (",
        "              <span",
        "                key={e.key}",
        '                className="bg-card text-muted-foreground pointer-events-none absolute rounded-md border px-1.5 py-px text-micro font-medium"',
        '                style={{ left: e.lx, top: e.ly, transform: "translate(-50%, -50%)" }}',
        "                data-graph-edge-label={e.label}",
        "              >",
        "                {e.label}",
        "              </span>",
        "            )",
        "        )}",
        "      </div>",
        "    </div>",
        "  );",
        "}",
        "",
    )
    s = s.replace(old_node, new_node)
    rep(J("  // Inline height follows the layout so a 3-node chain is not a tall empty box; in a picture",
          "  // (VizFigureContext) a long chain gets the height it needs instead of shrinking to fit 420px.",
          "  const figure = React.useContext(VizFigureContext);",
          "  const height = Math.min(figure ? 1600 : 420, Math.max(160, lay.height + 24));"),
        J("  // Inline height follows the layout so a 3-node chain is not a tall empty box. In a picture",
          "  // (VizFigureContext, the column width) the graph is drawn still, at the height it needs.",
          "  const figure = React.useContext(VizFigureContext);",
          "  const height = Math.min(420, Math.max(160, lay.height + 24));",
          "  if (figure > 0) {",
          "    return (",
          '      <div className="asb-flow p-3">',
          "        <GraphFigure dag={dag} lay={lay} width={figure} />",
          "      </div>",
          "    );",
          "  }"))
    rep(J("      {/* data-edges/data-layout: the render page (render.tsx) waits for the edges and fits the picture itself. */}",
          '      <div ref={box} className="asb-flow" data-edges={dag.edges.length} data-layout={`${lay.width} ${lay.height}`} style={fullscreen ? { flex: 1, minHeight: 0 } : { height }} onMouseLeave={() => setHover(null)}>'),
        '      <div ref={box} className="asb-flow" style={fullscreen ? { flex: 1, minHeight: 0 } : { height }} onMouseLeave={() => setHover(null)}>')
    return s

def ctx(s, nl):
    J = lambda *lines: nl.join(lines)
    old = J(" * True on the render page a sandbox captures as a picture (render.tsx): a block that caps its",
            " * height for the chat column (the graph canvas) may grow to show everything, since a picture",
            " * cannot be scrolled or zoomed.",
            " */",
            "export const VizFigureContext = React.createContext(false);")
    new = J(" * The picture's column width on the render page a sandbox captures (render.tsx), 0 elsewhere.",
            " * A block that caps its height or waits on measurement for the chat column (the graph canvas)",
            " * draws itself still and in full instead, since a picture cannot be scrolled or zoomed.",
            " */",
            "export const VizFigureContext = React.createContext(0);")
    assert old in s
    return s.replace(old, new)

def page(s, nl):
    J = lambda *lines: nl.join(lines)
    def rep(old, new):
        nonlocal s
        assert old in s, old[:70]
        s = s.replace(old, new)
    a = s.index("/**" + nl + " * The graph viewport's pan and zoom"); b = s.index("function settleForMoli() {")
    s = s[:a] + s[b:]
    a = s.index('  const ns = "http://www.w3.org/2000/svg";'); b = s.index("}" + nl + nl + "function Page() {")
    s = s[:a] + s[b:]
    rep(J("/**",
          " * Moli (the sandbox browser) computes the right colour for an SVG fill or stroke written as var()",
          " * or oklch() but paints the raw value (var() comes out black, an oklch() stroke is not drawn at",
          " * all), so every SVG colour is written back as rgb(); and it clips",
          " * the graph canvas's edge layer, a 0 x 0 SVG that draws by visible overflow, with arrow markers",
          " * coloured by var(). Chromium needs none of this and is unchanged by it.",
          " */"),
        J("/**",
          " * Moli (the sandbox browser) computes the right colour for an SVG fill or stroke written as var()",
          " * or oklch() but paints the raw value (var() comes out black, an oklch() stroke is not drawn at",
          " * all), so every SVG colour is written back as rgb(). Chromium needs none of this and is",
          " * unchanged by it. (The graph draws itself still on this page: GraphFigure in GraphCanvas.tsx.)",
          " */"))
    rep(J("      // A graph is drawn once react-flow has measured its nodes: until then it has no edge paths.",
          '      const unfit = Array.from(document.querySelectorAll<HTMLElement>("[data-edges]")).some((b) => Number(b.dataset.edges) > 0 && !b.querySelector(".react-flow__edge-path"));',
          '      why = shimmer ? "shimmer" : unfit ? "edges" : size !== last ? "changing" : "";',
          "      same = size === last && !shimmer && !unfit ? same + 1 : 0;"),
        J('      why = shimmer ? "shimmer" : size !== last ? "changing" : "";',
          "      same = size === last && !shimmer ? same + 1 : 0;"))
    rep(J("      // Moli runs ResizeObserver callbacks only after a forced layout; react-flow measures its nodes",
          "      // and draws its edges from one, so every poll asks for a layout first.",
          '      for (const b of document.querySelectorAll("[data-edges], body")) b.getBoundingClientRect();',
          "      const size = document.body.innerHTML.length;"),
        "      const size = document.body.innerHTML.length;")
    rep(J("    // Ready when the page has stopped changing: no shimmer (a fence's chunk still loading), every",
          "    // graph canvas drawn (its edge paths exist, see data-edges), and the",
          "    // DOM the same size three polls in a row. A fixed delay fired before the lazy graph chunk had",
          "    // landed once and the edges were drawn from an empty layer. Ten seconds is the ceiling."),
        J("    // Ready when the page has stopped changing: no shimmer (a fence's chunk still loading) and",
          "    // the DOM the same size three polls in a row. A fixed delay fired before the lazy graph chunk",
          "    // had landed once. Ten seconds is the ceiling."))
    rep("      <VizFigureContext.Provider value={true}>", "      <VizFigureContext.Provider value={width}>")
    return s

rw("web/src/components/viz/GraphCanvas.tsx", canvas)
rw("web/src/components/viz/viz-fullscreen.tsx", ctx)
rw("web/src/render.tsx", page)
print("ok")
