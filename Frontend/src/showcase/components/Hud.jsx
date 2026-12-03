import { useEffect, useRef, useState } from 'react';
import { bus, state } from '../lib/store.js';
import { CHAPTERS } from '../gl/choreography.js';

const ANCHORS = [
  ['org0', 'ORG·A', 'modül 01'],
  ['org1', 'ORG·B', 'modül 02'],
  ['org2', 'ORG·C', 'modül 03'],
  ['org3', 'ORG·D', 'modül 04'],
  ['tco', 'TCO SAPMA', 'gerilim düğümü'],
  ['scan', 'MUAYENE', 'tarama hattı'],
];

/** Teknik çerçeve: cetveller, canlı kamera/kare/scroll telemetrisi, CAD imleç hatları, sahne etiketleri. */
export default function Hud({ route }) {
  const r = {
    cam: useRef(null),
    optics: useRef(null),
    fps: useRef(null),
    scroll: useRef(null),
    story: useRef(null),
    load: useRef(null),
    marker: useRef(null),
    rx: useRef(null),
    ry: useRef(null),
    rl: useRef(null),
    anchors: useRef(null),
  };
  const [chapter, setChapter] = useState(state.chapter);

  useEffect(() => {
    state.hud = {
      cam: r.cam.current,
      optics: r.optics.current,
      fps: r.fps.current,
      scroll: r.scroll.current,
      story: r.story.current,
      load: r.load.current,
      marker: r.marker.current,
      rx: r.rx.current,
      ry: r.ry.current,
      rl: r.rl.current,
      anchors: [...r.anchors.current.querySelectorAll('[data-anchor]')],
    };
    const off = bus.on('chapter', setChapter);
    return () => {
      off();
      state.hud = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ch = CHAPTERS[chapter] || CHAPTERS[0];

  return (
    <>
    <div className="hud-under" aria-hidden="true">
      <div className="hud__cross">
        <i className="hud__cx" ref={r.rx} />
        <i className="hud__cy" ref={r.ry} />
        <span className="hud__cl mono" ref={r.rl}>
          BASILI TUT · TEKİL YÜK
        </span>
      </div>

      <div className="hud__anchors" ref={r.anchors}>
        {ANCHORS.map(([id, t, s]) => (
          <div key={id} className={`hud__anchor ${id.startsWith('org') ? 'is-org' : ''}`} data-anchor={id}>
            <span className="hud__anchor-l" />
            <b className="mono">{t}</b>
            <small className="mono">{s}</small>
          </div>
        ))}
      </div>
    </div>
    <div className={`hud ${route === 'login' ? 'is-login' : ''} ${chapter >= 5 ? 'is-os' : ''}`} aria-hidden="true">
      <div className="hud__frame">
        <i className="hud__c hud__c--tl" />
        <i className="hud__c hud__c--tr" />
        <i className="hud__c hud__c--bl" />
        <i className="hud__c hud__c--br" />
      </div>

      <div className="hud__ruler hud__ruler--l">
        <div className="hud__ticks" />
        <div className="hud__marker" ref={r.marker}>
          <span className="mono">▸</span>
        </div>
      </div>

      <div className="hud__ruler hud__ruler--r">
        {CHAPTERS.map((c, i) => (
          <span key={c.code} className={`hud__sec mono ${i === chapter ? 'is-on' : ''}`}>
            {c.code}
          </span>
        ))}
      </div>

      <div className="hud__chapter mono">
        <b>{ch.code === '06' ? '—' : ch.code}</b>
        <span>// 05</span>
        <em>{ch.label}</em>
      </div>

      <div className="hud__read hud__read--bl mono">
        <div>
          <span>KAMERA</span>
          <b ref={r.cam}>X +00.00 Y +00.00 Z +00.00</b>
        </div>
        <div>
          <span>OPT</span>
          <b ref={r.optics}>FOV 40.0°</b>
        </div>
        <div>
          <span>YÜK</span>
          <b ref={r.load}>x +00.00 m</b>
        </div>
      </div>

      <div className="hud__read hud__read--br mono">
        <div>
          <span>FPS</span>
          <b ref={r.fps}>060</b>
        </div>
        <div>
          <span>AKIŞ</span>
          <b ref={r.scroll}>00000 px</b>
        </div>
        <div>
          <span>SAHNE</span>
          <b ref={r.story}>0.000</b>
        </div>
      </div>

    </div>
    </>
  );
}
