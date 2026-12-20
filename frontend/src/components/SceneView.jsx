import { useEffect, useRef, useState } from "react";
import { withKey } from "../auth.js";
import "../../../static/navigation.js";
import { startSensory } from "../../../static/sensory.js";
import "./scene.css";

export default function SceneView({world, node, outside, transients = [], parent, onJump, passageLoadStatus, onPassageRetry, wrapPassage, onWrapCross, seed, worldComplete, wholeStatus, onLoadWhole}) {
  const navigation = useRef(null);
  const [view, setView] = useState(() => ({
    map: history.state?.worldMap ?? ["", "/map"].includes(location.pathname.replace(/\/$/, "")),
    lastScene: null,
  }));
  useEffect(() => {
    navigation.current.context = {
      node, parent, seed, outside, jump: onJump, status: passageLoadStatus, retry: onPassageRetry,
      wrap: wrapPassage, cross: onWrapCross, view: view.map ? "Living scene" : "World map",
      switchView() {
        // Each history entry remembers the player's choice across reloads.
        history.replaceState({ ...history.state, worldMap: !view.map }, "");
        setView({ map: !view.map, lastScene: view.map ? null : { node: outside && parent ? parent : node, seed } });
      },
    };
  }, [node, parent, seed, outside, onJump, passageLoadStatus, onPassageRetry, wrapPassage, onWrapCross, view.map]);

  // Retain the last plate while browsing. Switching views at one place must
  // not request a second generated image, or generate plates for map travel.
  // At a sealed threshold the player stands in the place before the room, so
  // that place is drawn: the room's own picture shows what the seal withholds.
  const stoodIn = outside && parent ? parent : node;
  const scene = view.map ? view.lastScene : { node: stoodIn, seed };
  return <section className="scene-view cinematic-scene" aria-label={view.map ? "World map" : "Living scene"}>
    {scene && <SceneArt key={scene.node.name} node={scene.node} seed={scene.seed} visible={!view.map} transients={transients} />}
    {view.map && <WorldMap world={world} currentNode={node} outside={outside} onJump={onJump} navigation={navigation}
      worldComplete={worldComplete} wholeStatus={wholeStatus} onLoadWhole={onLoadWhole} />}
    <enfolded-navigation ref={navigation} />
  </section>;
}

// Load the vendored map renderer on first use. Passages and interactions
// stay usable even if the browser loses the connection during that read.
function WorldMap({navigation, ...props}) {
  const [MapView, setMapView] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    import("./MapView.jsx").then(module => {
      if (active) setMapView(() => module.default);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, []);
  if (MapView) {
    // The player may already have tabbed on while the chunk loaded.
    const atToggle = navigation.current?.shadowRoot.activeElement?.dataset.target === "view";
    return <MapView {...props} focusOnOpen={atToggle} />;
  }
  return <p role="status">{failed ? "The map could not open. You can still travel using the passages below." : "Opening the world map…"}</p>;
}

function SceneArt({node, seed, visible, transients}) {
  const canvas = useRef(null), liveTransients = useRef(transients);
  const caption = useRef(null);
  liveTransients.current = transients;
  const [image, setImage] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  // Keep the generated background through ripples and changes of light.
  // If the subject itself changes (e.g. a broken mirror is mended), draw
  // from the new conditions locally. Never buy another picture on a wave.
  const plated = !!node.senses?.plate;
  const p = node.properties ?? {};
  const subject = JSON.stringify([seed, node.name, p.shape, p.biome, p.terrain,
    p.material, p.condition, p.surface, !!p.fractured, p.geometry]);
  const changed = !plated && image && image.subject !== subject;
  useEffect(() => {
    const abort = new AbortController(); let current = true;
    setImage(null);
    if (!plated) fetch(withKey("/image"), {
      method: 'POST', headers: {'Content-Type': 'application/json'}, signal: abort.signal,
      body: JSON.stringify({node_name: node.name, seed: seed ?? 0}),
    }).then(r => r.ok ? r.json() : null).then(data => {
      // Capture the subject at request time, even if the response arrives
      // after the material change.
      if (current && typeof data?.url === 'string' && data.url) setImage({url: data.url, subject});
    }).catch(() => {});
    return () => { current = false; abort.abort(); };
  }, [seed, node.name, plated]);
  useEffect(() => {
    if (!visible) return;
    const credit = caption.current;
    if (!canvas.current.getContext('2d')) {
      credit.textContent = '';
      setUnavailable(true);
      return;
    }
    setUnavailable(false);
    return startSensory(canvas.current, node, {
      imageUrl: plated || changed ? null : image?.url, seed,
      transients: () => liveTransients.current,
      onArtSource: text => { credit.textContent = changed ? `The place has changed. ${text}` : text; },
    });
  }, [node, seed, plated, image, visible, changed]);
  return visible && <figure className="scene-figure">
    <div className="scene-art">
      <canvas ref={canvas} className="living-canvas" role="img" aria-labelledby="node-name" aria-describedby="node-description scene-art-source" />
      {unavailable && <p className="scene-fallback">The view is quiet. The passages remain open to exploration.</p>}
    </div>
    <figcaption id="scene-art-source" ref={caption} className="art-source" />
  </figure>;
}
