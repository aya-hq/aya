"""Draws the SVG icon options and renders each at 1024 px. Run: python3 make.py"""
import math, pathlib, subprocess
OUT = pathlib.Path(__file__).parent / "svg"
def squircle(c=512, r=412, n=5.0, k=180):
    p = []
    for i in range(k):
        t = 2*math.pi*i/k; x, y = math.cos(t), math.sin(t)
        p.append(f"{c+r*math.copysign(abs(x)**(2/n),x):.1f},{c+r*math.copysign(abs(y)**(2/n),y):.1f}")
    return "M" + "L".join(p) + "Z"
SQ = squircle()
def lin(i, *stops, d=(0,0,0,1)):
    s = "".join(f'<stop offset="{j/(len(stops)-1):.3f}" stop-color="{c}"/>' for j, c in enumerate(stops))
    return f'<linearGradient id="{i}" x1="{d[0]}" y1="{d[1]}" x2="{d[2]}" y2="{d[3]}">{s}</linearGradient>'
def polar(r, deg, c=512, cy=512):
    a = math.radians(deg); return f"{c+r*math.cos(a):.1f} {cy+r*math.sin(a):.1f}"
def sector(r0, r1, a, b):
    return f"M{polar(r1,a)}A{r1} {r1} 0 0 1 {polar(r1,b)}L{polar(r0,b)}A{r0} {r0} 0 0 0 {polar(r0,a)}Z"
EYE = "M212 512C300 372 402 312 512 312S724 372 812 512C724 652 622 712 512 712S300 652 212 512Z"
I = {}
def icon(name, bg, body, defs="", edge=.16):
    I[name] = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>{lin("bg",*bg)}{lin("edge","#fff","#ffffff00")}<clipPath id="tile"><path d="{SQ}"/></clipPath>{defs}</defs><path d="{SQ}" fill="url(#bg)"/><g clip-path="url(#tile)">{body}<path d="{SQ}" fill="none" stroke="url(#edge)" stroke-opacity="{edge}" stroke-width="10"/></g></svg>'''
S = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'
icon("01-code-eye", ("#20303a","#0a1116"), f'<g {S} stroke="url(#m)" stroke-width="72"><path d="M400 322L222 512L400 702"/><path d="M624 322L802 512L624 702"/></g><circle cx="512" cy="512" r="92" fill="#fff4df"/>', lin("m","#a5f3c4","#3fbf86"))
icon("02-chevron-a", ("#5fe0a0","#12805c"), f'<path {S} stroke="#fff" stroke-width="104" d="M286 706L512 300L738 706"/><rect x="432" y="640" width="160" height="92" rx="26" fill="#083a2b"/>', edge=.4)
icon("03-iris-panes", ("#ffffff","#e6e9ef"), '<mask id="x"><path d="M0 0H1024V1024H0Z" fill="#fff"/><path d="M512 0V1024M0 512H1024" stroke="#000" stroke-width="30"/></mask><g mask="url(#x)">' + "".join(f'<path d="{sector(132,312,a,a+90)}" fill="{c}"/>' for a,c in ((180,"#35c98b"),(270,"#3b8cff"),(0,"#8a63f4"),(90,"#ff7a59"))) + '</g><circle cx="512" cy="512" r="92" fill="#151a22"/><circle cx="542" cy="480" r="24" fill="#fff"/>', edge=0)
icon("04-iris-refined", ("#1c2529","#080c0e"), '<circle cx="512" cy="512" r="290" fill="url(#ir)"/>' + "".join(f'<path d="M{polar(168,a)}L{polar(252,a)}" stroke="#0b1512" stroke-opacity=".55" stroke-width="20" stroke-linecap="round"/>' for a in range(0,360,20)) + '<circle cx="512" cy="512" r="136" fill="#070a0b"/><circle cx="588" cy="436" r="44" fill="#ff5a4f"/>', lin("ir","#b9f7cf","#2fae78"))
icon("05-aya-face", ("#ffb27a","#f0604d"), f'<g transform="translate(39 72) scale(.86)"><g {S} stroke="#fff8ee" stroke-width="58"><circle cx="296" cy="482" r="92"/><path d="M388 390V574"/><circle cx="776" cy="482" r="92"/><path d="M868 390V574"/><path d="M482 400L536 540M590 400L492 664"/></g><circle cx="296" cy="482" r="32" fill="#4a1420"/><circle cx="776" cy="482" r="32" fill="#4a1420"/></g>', edge=.4)
icon("06-prompt-pupil", ("#3a2350","#170d26"), f'<path d="{EYE}" fill="#fff1dc"/><circle cx="512" cy="512" r="172" fill="url(#c)"/><path {S} stroke="#fff" stroke-width="46" d="M470 436L546 512L470 588"/>', lin("c","#ff9a76","#ee4f6b"))
icon("07-owl", ("#4a55c8","#1a1d55"), '<path d="M232 300C300 330 360 336 512 336S724 330 792 300C822 420 816 540 780 640C730 770 620 812 512 812S294 770 244 640C208 540 202 420 232 300Z" fill="#11143d"/>' + "".join(f'<circle cx="{x}" cy="516" r="122" fill="url(#o)"/><circle cx="{x}" cy="516" r="58" fill="#11143d"/><circle cx="{x+22}" cy="494" r="18" fill="#fff"/>' for x in (380,644)) + '<path d="M476 624H548L512 688Z" fill="#ffb648" stroke="#ffb648" stroke-width="16" stroke-linejoin="round"/>', lin("o","#ffe08a","#ff9f2e"))
icon("08-sunrise", ("#ffcf87","#ff6f7d","#8a3ea8"), '<clipPath id="h"><rect x="0" y="0" width="1024" height="604"/></clipPath><g clip-path="url(#h)"><circle cx="512" cy="604" r="272" fill="#fff6e6"/><circle cx="512" cy="604" r="176" fill="#ff8a5c"/><circle cx="512" cy="604" r="88" fill="#4b1a5e"/></g><rect x="212" y="628" width="600" height="40" rx="20" fill="#fff6e6"/><rect x="332" y="702" width="360" height="40" rx="20" fill="#fff6e6" fill-opacity=".6"/>', edge=.4)
icon("09-aperture", ("#171a35","#080916"), "".join(f'<g transform="rotate({i*60} 512 512)"><path d="M512 512C410 430 410 290 512 206C614 290 614 430 512 512Z" transform="translate(74 0)" fill="{c}" fill-opacity=".82"/></g>' for i,c in enumerate(("#7c5cff","#5a7dff","#34a9ff","#2ad4d9","#48e5a4","#b06bff"))) + '<circle cx="512" cy="512" r="84" fill="#080916"/><circle cx="512" cy="512" r="36" fill="#fff"/>')
icon("10-window-buddy", ("#e9fff3","#a9e8c8"), '<rect x="232" y="292" width="560" height="440" rx="92" fill="#12201c"/><rect x="352" y="420" width="84" height="148" rx="42" fill="#7ff0b2"/><rect x="588" y="420" width="84" height="148" rx="42" fill="#7ff0b2"/><rect x="456" y="626" width="112" height="30" rx="15" fill="#ff7a59"/>', edge=.5)
icon("11-agents-orbit", ("#222a38","#0c1018"), "".join(f'<circle cx="{polar(268,a-90).split()[0]}" cy="{polar(268,a-90).split()[1]}" r="{54 if a==45 else 42}" fill="{"#ff6b57" if a==45 else "#6fe3a5"}" fill-opacity="{1 if a==45 else .45+a/360*.55:.2f}"/>' for a in range(0,360,45)) + '<circle cx="512" cy="512" r="136" fill="#fff4df"/><circle cx="548" cy="476" r="56" fill="#0c1018"/>')
icon("12-split-eye", ("#2f7bff","#1436a8"), f'<clipPath id="l"><rect x="0" y="0" width="494" height="1024"/></clipPath><clipPath id="r"><rect x="530" y="0" width="494" height="1024"/></clipPath><g clip-path="url(#l)"><path d="{EYE}" fill="#fff"/><circle cx="512" cy="512" r="124" fill="#1436a8"/></g><g clip-path="url(#r)"><path d="{EYE}" fill="#9fe8ff"/><circle cx="512" cy="512" r="124" fill="#1436a8"/></g>', edge=.4)
for n, s in I.items():
    (OUT/f"{n}.svg").write_text(s)
    subprocess.run(["rsvg-convert","-w","1024",str(OUT/f"{n}.svg"),"-o",str(OUT/f"{n}.png")], check=True)
