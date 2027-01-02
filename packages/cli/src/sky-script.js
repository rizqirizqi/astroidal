(function () {
  var dataElement = document.getElementById("astroidal-data");
  var canvas = document.getElementById("sky");
  var tip = document.getElementById("tip");
  var detail = document.getElementById("detail");
  var sky = canvas && canvas.closest(".sky");
  if (!dataElement || !canvas || !dataElement.textContent || !sky) return;
  function buildScene(nextData) {
    var nextFindings = nextData.findings || [];
    var nextEdges = nextData.edges || [];
    var nextNodes = (nextData.nodes || []).map(function (node, index) {
      return {
        index: index,
        id: node.id,
        name: node.name,
        kind: node.kind,
        path: node.path,
        line: node.line,
        signature: node.signature || "",
        spectral: node.spectral,
        role: node.role,
        units: node.units || [],
        prs: node.prs || [],
        endLine: node.endLine || node.line,
        complexity: node.complexity || 0,
        complexityDelta: node.complexityDelta || 0,
        additions: node.additions || 0,
        deletions: node.deletions || 0,
        oldLine: node.oldLine || 0,
        oldEndLine: node.oldEndLine || 0,
        excerpt: node.excerpt || "",
        findings: [],
        x: 0,
        y: 0,
        r: node.role === "neighbor" ? 3.4 : 5.2,
        placed: false,
      };
    });
    var nextById = {};
    nextNodes.forEach(function (node) {
      nextById[node.id] = node;
    });
    nextFindings.forEach(function (finding) {
      membersForFinding(finding, nextNodes).forEach(function (node) {
        if (node.findings.indexOf(finding) === -1) node.findings.push(finding);
      });
    });
    nextNodes.forEach(function (node) {
      if (node.findings.length) node.r = 7.5;
    });
    return {
      findings: nextFindings,
      edges: nextEdges,
      nodes: nextNodes,
      byId: nextById,
    };
  }

  var data = JSON.parse(dataElement.textContent);
  var context = canvas.getContext("2d");
  var scene = buildScene(data);
  var findings = scene.findings;
  var edges = scene.edges;
  var nodes = scene.nodes;
  var byId = scene.byId;

  var camera = { x: 0, y: 0, scale: 1 };
  var selected = null;
  var hover = null;
  var drag = null;
  var pan = null;
  var down = null;
  var spaceDown = false;
  var filter = "all";
  var moved = false;
  var clusters = [];
  var treeLinks = [];
  var mapStars = [];
  var selectedMap = null;
  var hoverMap = null;
  var mapMode = "map";
  var reduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var stars = [];
  var minorStars = [];
  var random = mulberry32(42);
  for (var star = 0; star < 140; star += 1) {
    stars.push({
      x: (random() - 0.5) * 3600,
      y: (random() - 0.5) * 2400,
      s: random() * 1.3 + 0.25,
      a: random(),
    });
  }

  function seedMinorStars() {
    minorStars = [];
    var width = Math.max(1, canvas.clientWidth || 800);
    var height = Math.max(1, canvas.clientHeight || 600);
    var count = Math.max(420, Math.floor((width * height) / 1400));
    var dustRandom = mulberry32(84);
    for (var dust = 0; dust < count; dust += 1) {
      minorStars.push({
        x: dustRandom() * width,
        y: dustRandom() * height,
        s: dustRandom() * 0.7 + 0.12,
        a: dustRandom() * 0.6,
      });
    }
  }

  function resize() {
    var bounds = canvas.getBoundingClientRect();
    var ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(bounds.width * ratio));
    canvas.height = Math.max(1, Math.floor(bounds.height * ratio));
    seedMinorStars();
    layout();
    if (!moved) fitCamera();
    draw();
  }

  function resetPlacement() {
    clusters = [];
    treeLinks = [];
    mapStars = [];
    nodes.forEach(function (node) {
      node.placed = false;
    });
  }

  function activeMindmap() {
    if (filter !== "all") {
      var unit = null;
      (data.units || []).forEach(function (item) {
        if (item.id === filter) unit = item;
      });
      if (unit && unit.mindmap) return unit.mindmap;
    }
    return data.mindmap || null;
  }

  function usingAgentMap() {
    return mapMode === "map" && mapStars.length > 0;
  }

  function buildClouds(byPath) {
    var paths = Object.keys(byPath).sort();
    var claimed = {};
    var clouds = [];
    (data.groups || []).forEach(function (group) {
      var members = (group.paths || []).filter(function (path) {
        return byPath[path] && !claimed[path];
      });
      if (!group.name || members.length < 2) return;
      members.forEach(function (path) {
        claimed[path] = true;
      });
      clouds.push({ label: group.name, kind: "logic", paths: members });
    });
    var directories = {};
    paths.forEach(function (path) {
      if (claimed[path]) return;
      var key = directoryKey(path);
      if (!directories[key]) directories[key] = [];
      directories[key].push(path);
    });
    var directoryNames = Object.keys(directories).sort();
    directoryNames.forEach(function (key) {
      clouds.push({
        label: directoryLabel(key, directoryNames),
        kind: "directory",
        paths: directories[key],
      });
    });
    return clouds;
  }

  function changedByPath() {
    var byPath = {};
    nodes.forEach(function (node) {
      if (node.role !== "changed") return;
      if (!byPath[node.path]) byPath[node.path] = [];
      byPath[node.path].push(node);
    });
    return byPath;
  }

  function placeNeighbors() {
    var neighborSlot = {};
    nodes
      .filter(function (node) {
        return node.role === "neighbor";
      })
      .forEach(function (node, index) {
        var link = linkedChange(node);
        if (!link) {
          place(node, Math.cos(index) * 280, Math.sin(index) * 280);
          return;
        }
        var slot = neighborSlot[link.id] || 0;
        neighborSlot[link.id] = slot + 1;
        var away = mapMode === "map" ? 0 : Math.atan2(link.y, link.x);
        var distance = mapMode === "map" ? 54 + slot * 22 : 72 + slot * 26;
        place(
          node,
          link.x + Math.cos(away) * distance,
          link.y +
            Math.sin(away) * distance +
            (mapMode === "map" ? (slot % 2 === 0 ? -18 : 18) : 0),
        );
      });
  }

  function layout() {
    resetPlacement();
    selectedMap = null;
    hoverMap = null;
    if (mapMode === "sky") layoutSky();
    else if (activeMindmap()) layoutAgentMap(activeMindmap());
    else layoutAstMap();
  }

  function layoutSky() {
    var byPath = changedByPath();
    var clouds = buildClouds(byPath);
    clouds.forEach(function (cloud, index) {
      var turn = index * 2.399963;
      var ring = clouds.length === 1 ? 0 : 120 + Math.sqrt(index) * 210;
      cloud.x = Math.cos(turn) * ring;
      cloud.y = Math.sin(turn) * ring * 0.86;
    });
    var files = [];
    clouds.forEach(function (cloud) {
      cloud.paths.forEach(function (path, index) {
        var wobble = hash(path);
        var turn = index * 2.399963 + wobble * 0.7;
        var ring =
          cloud.paths.length === 1
            ? 0
            : 78 + Math.sqrt(index) * 54 + wobble * 26;
        files.push({
          path: path,
          nodes: byPath[path].slice().sort(function (left, right) {
            return left.line - right.line;
          }),
          cloud: cloud,
          x: cloud.x + Math.cos(turn) * ring,
          y: cloud.y + Math.sin(turn) * ring,
          homeX: cloud.x + Math.cos(turn) * ring,
          homeY: cloud.y + Math.sin(turn) * ring,
        });
      });
    });
    relax(files);
    files.forEach(function (file) {
      file.nodes.forEach(function (node, index) {
        if (file.nodes.length === 1) {
          place(node, file.x, file.y);
          return;
        }
        var turn = (index / file.nodes.length) * Math.PI * 2 - Math.PI / 2;
        var ring = 26 + Math.min(file.nodes.length, 8) * 7;
        place(
          node,
          file.x + Math.cos(turn) * ring,
          file.y + Math.sin(turn) * ring,
        );
      });
      clusters.push({
        x: file.x,
        y: file.y,
        label: fileLabel(file.path),
        nodes: file.nodes,
        kind: "file",
      });
    });
    clouds.forEach(function (cloud) {
      var members = [];
      cloud.paths.forEach(function (path) {
        members = members.concat(byPath[path]);
      });
      clusters.push({ label: cloud.label, nodes: members, kind: cloud.kind });
    });
    placeNeighbors();
  }

  function layoutAgentMap(root) {
    var columnGap = 360;
    function measure(node, depth) {
      var kids = (node.children || []).map(function (child) {
        return measure(child, depth + 1);
      });
      if (!kids.length) return { node: node, kids: kids, height: 56 };
      var height =
        kids.reduce(function (sum, kid) {
          return sum + kid.height;
        }, 0) +
        (kids.length - 1) * 14;
      // Branch labels sit above the star, so keep a little extra vertical room.
      return { node: node, kids: kids, height: Math.max(64, height) };
    }
    function placeBranch(
      measured,
      x,
      top,
      parentStar,
      depth,
      ancestors,
      peerLabels,
    ) {
      var label = measured.node.label || "Change";
      var y = top + measured.height / 2;
      var star = {
        label: label,
        detail: measured.node.detail || "",
        paths: measured.node.paths || [],
        symbols: measured.node.symbols || [],
        finding: measured.node.finding === true,
        breadcrumb: ancestors.slice(),
        flowPeers: (peerLabels || []).filter(function (peer) {
          return peer !== label;
        }),
        x: x,
        y: y,
        r: measured.node.finding ? 8 : depth === 0 ? 10 : 6.2,
        depth: depth,
        labelAbove: depth < 2,
      };
      mapStars.push(star);
      if (parentStar)
        treeLinks.push({
          from: { x: parentStar.x, y: parentStar.y },
          to: { x: star.x, y: star.y },
          kind: depth === 1 ? "hub" : depth === 2 ? "dir" : "file",
        });
      var cursor = top;
      var kidLabels = measured.kids.map(function (kid) {
        return kid.node.label || "Change";
      });
      var trail = ancestors.concat(label);
      measured.kids.forEach(function (kid) {
        placeBranch(
          kid,
          x + columnGap,
          cursor,
          star,
          depth + 1,
          trail,
          kidLabels,
        );
        cursor += kid.height + 14;
      });
    }
    var tree = measure(root, 0);
    placeBranch(tree, 0, -tree.height / 2, null, 0, [], []);
  }

  function layoutAstMap() {
    var byPath = changedByPath();
    var clouds = buildClouds(byPath);
    var changed = nodes.filter(function (node) {
      return node.role === "changed";
    });
    var hub = {
      x: 0,
      y: 0,
      label: shortHubLabel(data.repoName || "Change"),
      nodes: changed,
      kind: "hub",
    };
    clusters.push(hub);
    var symbolGap = changed.length > 80 ? 26 : changed.length > 40 ? 32 : 38;
    var levels = clouds.map(function (cloud) {
      var files = cloud.paths
        .slice()
        .sort()
        .map(function (path) {
          var members = byPath[path].slice().sort(function (left, right) {
            return left.line - right.line;
          });
          return {
            path: path,
            nodes: members,
            height: Math.max(64, members.length * symbolGap + 24),
          };
        });
      var height = files.reduce(function (sum, file) {
        return sum + file.height;
      }, 0);
      return { cloud: cloud, files: files, height: Math.max(88, height) };
    });
    var total = levels.reduce(function (sum, level) {
      return sum + level.height + 28;
    }, 0);
    var cursor = levels.length ? -total / 2 : 0;
    levels.forEach(function (level) {
      var cloudY = cursor + level.height / 2;
      var cloudX = 220;
      level.cloud.x = cloudX;
      level.cloud.y = cloudY;
      treeLinks.push({
        from: { x: hub.x, y: hub.y },
        to: { x: cloudX, y: cloudY },
        kind: "hub",
      });
      var fileCursor = cursor;
      level.files.forEach(function (file) {
        var fileY = fileCursor + file.height / 2;
        var fileX = 460;
        treeLinks.push({
          from: { x: cloudX, y: cloudY },
          to: { x: fileX, y: fileY },
          kind: "dir",
        });
        file.nodes.forEach(function (node, index) {
          var symbolY =
            fileY + (index - (file.nodes.length - 1) / 2) * symbolGap;
          var symbolX = 700;
          place(node, symbolX, symbolY);
          treeLinks.push({
            from: { x: fileX, y: fileY },
            to: { x: symbolX, y: symbolY },
            kind: "file",
          });
        });
        clusters.push({
          x: fileX,
          y: fileY,
          label: fileLabel(file.path),
          nodes: file.nodes,
          kind: "file",
        });
        fileCursor += file.height;
      });
      var members = [];
      level.cloud.paths.forEach(function (path) {
        members = members.concat(byPath[path]);
      });
      clusters.push({
        x: cloudX,
        y: cloudY,
        label: level.cloud.label,
        nodes: members,
        kind: level.cloud.kind,
      });
      cursor += level.height + 28;
    });
    if (!levels.length && changed.length) {
      changed.forEach(function (node, index) {
        place(node, 320, (index - (changed.length - 1) / 2) * symbolGap);
        treeLinks.push({
          from: { x: hub.x, y: hub.y },
          to: { x: node.x, y: node.y },
          kind: "hub",
        });
      });
    }
    placeNeighbors();
  }

  function shortHubLabel(name) {
    var text = String(name || "Change");
    if (mapMode === "map") return text;
    return text.length > 28 ? text.slice(0, 27) + "..." : text;
  }

  function relax(files) {
    var linked = {};
    edges.forEach(function (edge) {
      var from = byId[edge.from];
      var to = byId[edge.to];
      if (!from || !to || from.path === to.path) return;
      linked[from.path + "|" + to.path] = true;
      linked[to.path + "|" + from.path] = true;
    });
    for (var step = 0; step < 46; step += 1) {
      var force = files.map(function () {
        return { x: 0, y: 0 };
      });
      for (var left = 0; left < files.length; left += 1) {
        for (var right = left + 1; right < files.length; right += 1) {
          var dx = files[right].x - files[left].x;
          var dy = files[right].y - files[left].y;
          var distance = Math.sqrt(dx * dx + dy * dy) || 0.1;
          var same = files[left].cloud === files[right].cloud;
          var gap = same ? 148 : 280;
          if (distance >= gap) continue;
          var push = ((gap - distance) / distance) * (same ? 0.18 : 0.28);
          force[left].x -= dx * push;
          force[left].y -= dy * push;
          force[right].x += dx * push;
          force[right].y += dy * push;
        }
      }
      files.forEach(function (file, index) {
        files.forEach(function (other) {
          if (file === other || !linked[file.path + "|" + other.path]) return;
          force[index].x += (other.x - file.x) * 0.045;
          force[index].y += (other.y - file.y) * 0.045;
        });
        force[index].x += (file.homeX - file.x) * 0.04;
        force[index].y += (file.homeY - file.y) * 0.04;
        file.x += Math.max(-14, Math.min(14, force[index].x));
        file.y += Math.max(-14, Math.min(14, force[index].y));
      });
    }
  }

  function directoryKey(path) {
    var parts = String(path).split("/");
    parts.pop();
    return parts.join("/") || "(root)";
  }

  function directoryLabel(key, keys) {
    if (key === "(root)") return "root";
    var parts = key.split("/");
    var broad = {
      lib: 1,
      src: 1,
      app: 1,
      apps: 1,
      packages: 1,
      components: 1,
      test: 1,
      tests: 1,
      __tests__: 1,
    };
    function tail(count) {
      var slice = parts.slice(-count);
      if (count === 1 && broad[slice[0]] && parts.length > 1)
        return parts.slice(-2).join("/");
      var text = slice.join("/");
      if (mapMode === "map") return text;
      return text.length > 32 ? text.slice(0, 31) + "..." : text;
    }
    for (var count = 1; count <= parts.length; count += 1) {
      var label = tail(count);
      var clash = keys.some(function (other) {
        if (other === key || other === "(root)") return false;
        var otherParts = other.split("/");
        var otherLabel =
          count === 1 &&
          broad[otherParts[otherParts.length - 1]] &&
          otherParts.length > 1
            ? otherParts.slice(-2).join("/")
            : otherParts.slice(-count).join("/");
        return otherLabel === label;
      });
      if (!clash) return label;
    }
    return parts.join("/");
  }

  function hash(value) {
    var total = 0;
    var text = String(value);
    for (var index = 0; index < text.length; index += 1)
      total = (total * 33 + text.charCodeAt(index)) % 997;
    return total / 997;
  }

  function linkedChange(node) {
    var found = null;
    edges.forEach(function (edge) {
      var otherId =
        edge.from === node.id ? edge.to : edge.to === node.id ? edge.from : "";
      var other = byId[otherId];
      if (other && other.role === "changed") found = other;
    });
    return found;
  }

  function place(node, x, y) {
    if (!node.placed) {
      node.x = x;
      node.y = y;
      node.placed = true;
    }
  }

  function mapCanvasLabel(text) {
    return String(text || "");
  }

  function trimName(name) {
    var text = String(name);
    if (mapMode === "map") return text;
    return text.length > 28 ? text.slice(0, 27) + "..." : text;
  }

  function canvasNodeName(node) {
    return mapMode === "map" ? mapCanvasLabel(node.name) : trimName(node.name);
  }

  function fileLabel(path) {
    var parts = String(path).split("/");
    var name = parts[parts.length - 1] || path;
    if (mapMode === "map") return name;
    return name.length > 34 ? name.slice(0, 33) + "..." : name;
  }

  function labelPixelWidth(text, font) {
    context.font = font;
    return context.measureText(String(text)).width;
  }

  var MIN_CAMERA_SCALE = 0.06;

  function contentBoundingBox() {
    var box = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    function include(x, y, padX, padY) {
      box.minX = Math.min(box.minX, x - padX);
      box.minY = Math.min(box.minY, y - padY);
      box.maxX = Math.max(box.maxX, x + padX);
      box.maxY = Math.max(box.maxY, y + padY);
    }
    if (usingAgentMap()) {
      mapStars.forEach(function (star) {
        var font =
          star.depth === 0
            ? "13px ui-monospace, monospace"
            : "12px ui-monospace, monospace";
        var padX = Math.max(160, labelPixelWidth(star.label, font) / 2 + 24);
        include(star.x, star.y, padX, 36);
      });
    } else {
      nodes.forEach(function (node) {
        include(node.x, node.y, 120, 48);
      });
    }
    if (!isFinite(box.minX)) return null;
    return box;
  }

  function scaleToFitBox(box) {
    var width = canvas.clientWidth || 800;
    var height = canvas.clientHeight || 600;
    var spanX = Math.max(box.maxX - box.minX + 160, 280);
    var spanY = Math.max(box.maxY - box.minY + 160, 220);
    return Math.min((width - 48) / spanX, (height - 48) / spanY);
  }

  function minZoomScale() {
    var box = contentBoundingBox();
    if (!box) return MIN_CAMERA_SCALE;
    return Math.max(MIN_CAMERA_SCALE, scaleToFitBox(box) * 0.82);
  }

  function fitCamera() {
    var box = contentBoundingBox();
    if (!box) {
      camera.scale = 1;
      camera.x = 0;
      camera.y = 0;
      return;
    }
    var fitScale = scaleToFitBox(box);
    camera.scale = Math.min(1.25, Math.max(MIN_CAMERA_SCALE, fitScale));
    camera.x = -((box.minX + box.maxX) / 2);
    camera.y = -((box.minY + box.maxY) / 2);
  }

  function findingLocations(finding) {
    if (finding.locations && finding.locations.length) return finding.locations;
    return [
      {
        path: finding.path,
        line: finding.line,
        quote: finding.quote || "",
        symbol: finding.symbol || null,
      },
    ];
  }

  var MINDMAP_CUSP_STOP_WORDS = {
    the: 1,
    and: 1,
    for: 1,
    with: 1,
    from: 1,
    that: 1,
    this: 1,
    when: 1,
    still: 1,
    into: 1,
    can: 1,
    not: 1,
    are: 1,
    was: 1,
    has: 1,
    have: 1,
  };

  function mindmapCuspKey(text) {
    return String(text || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function mindmapCuspTokens(text) {
    var words = mindmapCuspKey(text).split(" ");
    var out = {};
    words.forEach(function (word) {
      if (word.length >= 3 && !MINDMAP_CUSP_STOP_WORDS[word]) out[word] = true;
    });
    return out;
  }

  function mapStarMatchesFinding(starLabel, finding) {
    var summary = finding.summary || finding.description || "";
    var key = mindmapCuspKey(starLabel);
    var cusp = mindmapCuspKey(summary);
    if (
      key &&
      cusp &&
      (key === cusp || key.includes(cusp) || cusp.includes(key))
    )
      return true;
    var left = mindmapCuspTokens(starLabel);
    var right = mindmapCuspTokens(summary);
    var shared = 0;
    Object.keys(left).forEach(function (word) {
      if (right[word]) shared += 1;
    });
    return shared >= 2;
  }

  function findingsForMapStar(star) {
    if (!star || !star.finding) return [];
    return findings.filter(function (finding) {
      return mapStarMatchesFinding(star.label, finding);
    });
  }

  function membersForFinding(finding, pool) {
    var nodePool = pool || nodes;
    if (!nodePool) return [];
    var members = [];
    findingLocations(finding).forEach(function (location) {
      var matches = nodePool.filter(function (node) {
        return location.path === node.path;
      });
      var changed = matches.filter(function (node) {
        return node.role === "changed";
      });
      var pool = changed.length ? changed : matches;
      if (!pool.length) return;
      var pick = pool[0];
      if (location.symbol) {
        var named = pool.find(function (node) {
          return node.name === location.symbol;
        });
        if (named) pick = named;
      } else if (typeof location.line === "number") {
        var covering = pool.filter(function (node) {
          return (
            node.kind !== "file" &&
            location.line >= node.line &&
            location.line <= node.endLine
          );
        });
        pick = (covering.length ? covering : pool).reduce(
          function (best, node) {
            return Math.abs(node.line - location.line) <
              Math.abs(best.line - location.line)
              ? node
              : best;
          },
          covering.length ? covering[0] : pool[0],
        );
      }
      if (pick && members.indexOf(pick) === -1) members.push(pick);
    });
    return members;
  }

  function colorFor(node) {
    if (node.findings.length) return "#FFB020";
    if (node.spectral === "contract") return "#D2B4FF";
    if (node.spectral === "logic") return "#00F2FE";
    if (node.role === "neighbor") return "#7E8BA3";
    return "#C5D0E2";
  }

  function isVisible(node) {
    if (filter === "all") return true;
    if (node.units.indexOf(filter) !== -1) return true;
    if (node.role !== "neighbor") return false;
    return edges.some(function (edge) {
      var otherId =
        edge.from === node.id ? edge.to : edge.to === node.id ? edge.from : "";
      var other = byId[otherId];
      return other && other.units.indexOf(filter) !== -1;
    });
  }

  function toScreen(x, y) {
    return {
      x: canvas.clientWidth / 2 + (x + camera.x) * camera.scale,
      y: canvas.clientHeight / 2 + (y + camera.y) * camera.scale,
    };
  }

  function toWorld(x, y) {
    return {
      x: (x - canvas.clientWidth / 2) / camera.scale - camera.x,
      y: (y - canvas.clientHeight / 2) / camera.scale - camera.y,
    };
  }

  function traceShape(node, x, y, radius) {
    context.beginPath();
    if (node.spectral === "contract" && node.role === "changed") {
      context.moveTo(x, y - radius);
      context.lineTo(x + radius, y);
      context.lineTo(x, y + radius);
      context.lineTo(x - radius, y);
      context.closePath();
      return;
    }
    if (node.spectral === "text" && node.role === "changed") {
      var side = radius * 1.7;
      context.rect(x - side / 2, y - side / 2, side, side);
      return;
    }
    context.arc(x, y, radius, 0, Math.PI * 2);
  }

  function edgeActive(edge) {
    var from = byId[edge.from];
    var to = byId[edge.to];
    if (mapMode === "map")
      return edgeTouches(edge, hover) || edgeTouches(edge, selected);
    if (from && to && from.path !== to.path) return true;
    if (!hover && !selected) return edges.length <= 80;
    return edgeTouches(edge, hover) || edgeTouches(edge, selected);
  }

  function drawTreeLinks() {
    treeLinks.forEach(function (link) {
      var start = toScreen(link.from.x, link.from.y);
      var end = toScreen(link.to.x, link.to.y);
      var midX = (start.x + end.x) / 2;
      context.strokeStyle =
        link.kind === "hub"
          ? "rgba(210,180,255,0.55)"
          : link.kind === "dir"
            ? "rgba(0,242,254,0.45)"
            : "rgba(0,242,254,0.28)";
      context.lineWidth =
        link.kind === "hub" ? 1.6 : link.kind === "dir" ? 1.3 : 1;
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.bezierCurveTo(midX, start.y, midX, end.y, end.x, end.y);
      context.stroke();
    });
  }

  function drawHub(cluster) {
    var point = toScreen(cluster.x, cluster.y);
    var glow = context.createRadialGradient(
      point.x,
      point.y,
      0,
      point.x,
      point.y,
      42,
    );
    glow.addColorStop(0, "rgba(0,242,254,0.55)");
    glow.addColorStop(1, "rgba(11,15,25,0)");
    context.fillStyle = glow;
    context.beginPath();
    context.arc(point.x, point.y, 42, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.arc(point.x, point.y, 10, 0, Math.PI * 2);
    context.fillStyle = "#00F2FE";
    context.fill();
    context.strokeStyle = "rgba(232,238,248,0.7)";
    context.lineWidth = 1.25;
    context.beginPath();
    context.arc(point.x, point.y, 16, 0, Math.PI * 2);
    context.stroke();
  }

  function drawBranch(cluster) {
    if (typeof cluster.x !== "number" || typeof cluster.y !== "number") return;
    if (!cluster.nodes.some(isVisible)) return;
    var point = toScreen(cluster.x, cluster.y);
    var color =
      cluster.kind === "logic"
        ? "#D2B4FF"
        : cluster.kind === "file"
          ? "rgba(0,242,254,0.85)"
          : "#00F2FE";
    var radius = cluster.kind === "file" ? 5.5 : 7;
    var glow = context.createRadialGradient(
      point.x,
      point.y,
      0,
      point.x,
      point.y,
      radius * 5,
    );
    glow.addColorStop(0, color);
    glow.addColorStop(1, "rgba(11,15,25,0)");
    context.fillStyle = glow;
    context.globalAlpha = 0.7;
    context.beginPath();
    context.arc(point.x, point.y, radius * 5, 0, Math.PI * 2);
    context.fill();
    context.globalAlpha = 1;
    context.beginPath();
    if (cluster.kind === "logic") {
      context.moveTo(point.x, point.y - radius);
      context.lineTo(point.x + radius, point.y);
      context.lineTo(point.x, point.y + radius);
      context.lineTo(point.x - radius, point.y);
      context.closePath();
    } else context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  }

  function edgeTouches(edge, node) {
    return Boolean(node) && (edge.from === node.id || edge.to === node.id);
  }

  function drawCloud(cluster) {
    var points = [];
    cluster.nodes.forEach(function (node) {
      if (!isVisible(node)) return;
      points.push(toScreen(node.x, node.y));
    });
    if (points.length === 0) return;
    var hull = points.length < 3 ? points : convexHull(points);
    var center = { x: 0, y: 0 };
    hull.forEach(function (point) {
      center.x += point.x;
      center.y += point.y;
    });
    center.x /= hull.length;
    center.y /= hull.length;
    var pad = cluster.kind === "logic" ? 42 : points.length === 1 ? 22 : 34;
    var expanded = hull.map(function (point) {
      var dx = point.x - center.x;
      var dy = point.y - center.y;
      var length = Math.sqrt(dx * dx + dy * dy) || 1;
      return {
        x: point.x + (dx / length) * pad,
        y: point.y + (dy / length) * pad,
      };
    });
    if (expanded.length === 1) {
      context.beginPath();
      context.arc(expanded[0].x, expanded[0].y, pad + 18, 0, Math.PI * 2);
    } else traceBlob(expanded);
    context.fillStyle =
      cluster.kind === "logic"
        ? "rgba(127,0,255,0.14)"
        : "rgba(0,242,254,0.055)";
    context.fill();
    context.strokeStyle =
      cluster.kind === "logic"
        ? "rgba(210,180,255,0.72)"
        : "rgba(0,242,254,0.32)";
    context.lineWidth = cluster.kind === "logic" ? 1.4 : 1;
    context.setLineDash(cluster.kind === "logic" ? [5, 5] : []);
    context.stroke();
    context.setLineDash([]);
  }

  function traceBlob(points) {
    function mid(a, b) {
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    context.beginPath();
    var start = mid(points[0], points[1 % points.length]);
    context.moveTo(start.x, start.y);
    for (var index = 0; index < points.length; index += 1) {
      var current = points[(index + 1) % points.length];
      var next = points[(index + 2) % points.length];
      var target = mid(current, next);
      context.quadraticCurveTo(current.x, current.y, target.x, target.y);
    }
    context.closePath();
  }

  function convexHull(points) {
    var sorted = points.slice().sort(function (a, b) {
      return a.x - b.x || a.y - b.y;
    });
    function cross(o, a, b) {
      return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    }
    var lower = [];
    sorted.forEach(function (point) {
      while (
        lower.length >= 2 &&
        cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
      )
        lower.pop();
      lower.push(point);
    });
    var upper = [];
    for (var index = sorted.length - 1; index >= 0; index -= 1) {
      var point = sorted[index];
      while (
        upper.length >= 2 &&
        cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
      )
        upper.pop();
      upper.push(point);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function paintLabel(text, x, y, fill, font, align, force, taken) {
    context.font = font;
    var measured = context.measureText(text).width;
    var width = mapMode === "map" ? measured : Math.min(168, measured);
    var left =
      align === "center" ? x - width / 2 : align === "right" ? x - width : x;
    var box = { x: left, y: y - 12, w: width, h: 15 };
    if (!force) {
      for (var index = 0; index < taken.length; index += 1) {
        var other = taken[index];
        if (
          box.x < other.x + other.w + 6 &&
          box.x + box.w + 6 > other.x &&
          box.y < other.y + other.h + 4 &&
          box.y + box.h + 4 > other.y
        )
          return;
      }
    }
    taken.push(box);
    context.textAlign = align;
    context.shadowColor = "rgba(11,15,25,0.95)";
    context.shadowBlur = 6;
    context.fillStyle = fill;
    context.fillText(text, x, y);
    context.textAlign = "left";
    context.shadowBlur = 0;
  }

  function fileAnchor(node) {
    var cluster = null;
    clusters.forEach(function (item) {
      if (item.kind === "file" && item.nodes.indexOf(node) !== -1)
        cluster = item;
    });
    if (!cluster) return toScreen(node.x, node.y);
    return toScreen(cluster.x, cluster.y);
  }

  function curvePoint(start, end) {
    var midX = (start.x + end.x) / 2;
    var midY = (start.y + end.y) / 2;
    var dx = end.x - start.x;
    var dy = end.y - start.y;
    var length = Math.sqrt(dx * dx + dy * dy) || 1;
    return { x: midX + (-dy / length) * 14, y: midY + (dx / length) * 14 };
  }

  var paintFrame = 0;
  function scheduleDraw() {
    if (paintFrame) return;
    paintFrame = requestAnimationFrame(function () {
      paintFrame = 0;
      draw();
    });
  }

  function draw() {
    var ratio = window.devicePixelRatio || 1;
    var width = canvas.clientWidth;
    var height = canvas.clientHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    var wash = context.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.1,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72,
    );
    wash.addColorStop(0, "rgba(127,0,255,0.13)");
    wash.addColorStop(0.42, "rgba(11,15,25,0)");
    wash.addColorStop(1, "rgba(5,7,12,0.45)");
    context.fillStyle = wash;
    context.fillRect(0, 0, width, height);
    minorStars.forEach(function (star) {
      context.globalAlpha = 0.1 + star.a * 0.32;
      context.fillStyle = "#E8EEF8";
      context.beginPath();
      context.arc(star.x, star.y, star.s, 0, Math.PI * 2);
      context.fill();
    });
    stars.forEach(function (star) {
      var point = toScreen(star.x, star.y);
      context.globalAlpha = 0.2 + star.a * 0.55;
      context.fillStyle = star.a > 0.82 ? "#00F2FE" : "#E8EEF8";
      context.beginPath();
      context.arc(point.x, point.y, star.s, 0, Math.PI * 2);
      context.fill();
    });
    context.globalAlpha = 1;
    if (mapMode === "map") drawTreeLinks();
    if (usingAgentMap()) {
      drawAgentMap();
      return;
    }
    clusters.forEach(function (cluster) {
      if (cluster.kind === "hub") {
        drawHub(cluster);
        return;
      }
      if (mapMode === "map") {
        if (
          cluster.kind === "directory" ||
          cluster.kind === "logic" ||
          cluster.kind === "file"
        )
          drawBranch(cluster);
        return;
      }
      if (cluster.kind !== "directory" && cluster.kind !== "logic") return;
      if (!cluster.nodes.some(isVisible)) return;
      drawCloud(cluster);
    });
    edges.forEach(function (edge) {
      if (!edgeActive(edge)) return;
      var from = byId[edge.from];
      var to = byId[edge.to];
      if (!from || !to || !isVisible(from) || !isVisible(to)) return;
      var start = toScreen(from.x, from.y);
      var end = toScreen(to.x, to.y);
      var bend = curvePoint(start, end);
      var hot = edgeTouches(edge, hover) || edgeTouches(edge, selected);
      var crosses = from.path !== to.path;
      context.strokeStyle =
        edge.kind === "caller"
          ? hot
            ? "rgba(255,176,32,0.9)"
            : "rgba(255,176,32,0.55)"
          : hot
            ? "rgba(0,242,254,0.95)"
            : crosses
              ? "rgba(0,242,254,0.62)"
              : "rgba(0,242,254,0.35)";
      context.lineWidth = hot ? 1.8 : crosses ? 1.45 : 1.05;
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.quadraticCurveTo(bend.x, bend.y, end.x, end.y);
      context.stroke();
    });
    nodes.forEach(function (node) {
      if (!isVisible(node)) return;
      var point = toScreen(node.x, node.y);
      var color = colorFor(node);
      var radius = node.r * (hover === node ? 1.35 : 1);
      var glow = context.createRadialGradient(
        point.x,
        point.y,
        0,
        point.x,
        point.y,
        radius * 6,
      );
      glow.addColorStop(0, color);
      glow.addColorStop(1, "rgba(11,15,25,0)");
      context.fillStyle = glow;
      context.globalAlpha = node.role === "neighbor" ? 0.35 : 0.85;
      context.beginPath();
      context.arc(point.x, point.y, radius * 6, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
      traceShape(node, point.x, point.y, radius);
      if (node.role === "neighbor") {
        context.strokeStyle = color;
        context.lineWidth = 1.25;
        context.stroke();
      } else {
        context.fillStyle = color;
        context.fill();
      }
      if (selected === node) {
        context.strokeStyle = "rgba(232,238,248,0.85)";
        context.lineWidth = 1.25;
        context.beginPath();
        context.arc(point.x, point.y, radius + 7, 0, Math.PI * 2);
        context.stroke();
      }
    });
    var taken = [];
    clusters.forEach(function (cluster) {
      if (cluster.kind === "hub") {
        var hubPoint = toScreen(cluster.x, cluster.y);
        paintLabel(
          cluster.label,
          hubPoint.x,
          hubPoint.y - 28,
          "#E8EEF8",
          "13px ui-monospace, monospace",
          "center",
          true,
          taken,
        );
        return;
      }
      if (cluster.kind !== "directory" && cluster.kind !== "logic") return;
      if (!cluster.nodes.some(isVisible)) return;
      if (mapMode === "map" && typeof cluster.x === "number") {
        var dirPoint = toScreen(cluster.x, cluster.y);
        paintLabel(
          cluster.label,
          dirPoint.x,
          dirPoint.y - 18,
          cluster.kind === "logic" ? "#D2B4FF" : "rgba(0,242,254,0.9)",
          "12px ui-monospace, monospace",
          "center",
          true,
          taken,
        );
        return;
      }
      var top = null;
      cluster.nodes.forEach(function (node) {
        if (!isVisible(node)) return;
        var point = toScreen(node.x, node.y);
        if (!top || point.y < top.y) top = point;
      });
      if (!top) return;
      paintLabel(
        cluster.label,
        top.x,
        top.y - 28,
        cluster.kind === "logic" ? "#D2B4FF" : "rgba(0,242,254,0.9)",
        "12px ui-monospace, monospace",
        "center",
        true,
        taken,
      );
    });
    clusters.forEach(function (cluster) {
      if (cluster.kind !== "file" || !cluster.nodes.some(isVisible)) return;
      if (mapMode !== "map" && cluster.nodes.length < 2) return;
      var point = toScreen(cluster.x, cluster.y);
      paintLabel(
        cluster.label,
        point.x,
        mapMode === "map"
          ? point.y - 16
          : point.y - 22 - cluster.nodes.length * 3,
        "rgba(0,242,254,0.8)",
        "11px ui-monospace, monospace",
        "center",
        mapMode === "map",
        taken,
      );
    });
    nodes.forEach(function (node) {
      if (node.role !== "changed" || !isVisible(node)) return;
      var point = toScreen(node.x, node.y);
      var forced = node === hover || node === selected;
      if (mapMode === "map") {
        paintLabel(
          canvasNodeName(node),
          point.x + node.r + 10,
          point.y + 4,
          forced ? "#E8EEF8" : "rgba(232,238,248,0.9)",
          "12px ui-monospace, monospace",
          "left",
          true,
          taken,
        );
        return;
      }
      var anchor = fileAnchor(node);
      var dx = point.x - anchor.x;
      var dy = point.y - anchor.y;
      var length = Math.sqrt(dx * dx + dy * dy) || 1;
      paintLabel(
        trimName(node.name),
        point.x + (dx / length) * (node.r + 10),
        point.y + (dy / length) * (node.r + 10) + 4,
        forced ? "#E8EEF8" : "rgba(232,238,248,0.9)",
        "12px ui-monospace, monospace",
        dx >= 0 ? "left" : "right",
        forced,
        taken,
      );
    });
  }

  function drawAgentMap() {
    var taken = [];
    mapStars.forEach(function (star) {
      var point = toScreen(star.x, star.y);
      var hot = star === hoverMap || star === selectedMap;
      var color = star.finding
        ? "#FFB020"
        : star.depth === 0
          ? "#00F2FE"
          : star.depth === 1
            ? "#D2B4FF"
            : "#00F2FE";
      var radius = star.r * (hot ? 1.35 : 1);
      var glow = context.createRadialGradient(
        point.x,
        point.y,
        0,
        point.x,
        point.y,
        radius * 6,
      );
      glow.addColorStop(0, color);
      glow.addColorStop(1, "rgba(11,15,25,0)");
      context.fillStyle = glow;
      context.globalAlpha = 0.85;
      context.beginPath();
      context.arc(point.x, point.y, radius * 6, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
      context.beginPath();
      if (star.depth === 1) {
        context.moveTo(point.x, point.y - radius);
        context.lineTo(point.x + radius, point.y);
        context.lineTo(point.x, point.y + radius);
        context.lineTo(point.x - radius, point.y);
        context.closePath();
      } else context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
      if (star === selectedMap) {
        context.strokeStyle = "rgba(232,238,248,0.85)";
        context.lineWidth = 1.25;
        context.beginPath();
        context.arc(point.x, point.y, radius + 7, 0, Math.PI * 2);
        context.stroke();
      }
      var mapLabel = mapCanvasLabel(star.label);
      if (star.labelAbove) {
        paintLabel(
          mapLabel,
          point.x,
          point.y - radius - 14,
          hot ? "#E8EEF8" : "rgba(232,238,248,0.92)",
          star.depth === 0
            ? "13px ui-monospace, monospace"
            : "12px ui-monospace, monospace",
          "center",
          true,
          taken,
        );
      } else {
        paintLabel(
          mapLabel,
          point.x + radius + 10,
          point.y + 4,
          hot ? "#E8EEF8" : "rgba(232,238,248,0.92)",
          "12px ui-monospace, monospace",
          "left",
          true,
          taken,
        );
      }
    });
  }

  function mapStarAt(x, y) {
    if (!usingAgentMap()) return null;
    var found = null;
    var best = Infinity;
    mapStars.forEach(function (star) {
      var point = toScreen(star.x, star.y);
      var dx = x - point.x;
      var dy = y - point.y;
      var distance = Math.sqrt(dx * dx + dy * dy);
      var starFont =
        star.depth === 0
          ? "13px ui-monospace, monospace"
          : "12px ui-monospace, monospace";
      var width = labelPixelWidth(mapCanvasLabel(star.label), starFont);
      var labelHit;
      if (star.labelAbove) {
        labelHit =
          x >= point.x - width / 2 - 8 &&
          x <= point.x + width / 2 + 8 &&
          y >= point.y - star.r - 28 &&
          y <= point.y - star.r - 2;
      } else {
        var labelX = point.x + star.r + 10;
        labelHit =
          x >= labelX - 8 &&
          x <= labelX + width + 8 &&
          y >= point.y - 12 &&
          y <= point.y + 10;
      }
      var hit = distance <= Math.max(32, star.r * 6 + 14) || labelHit;
      if (!hit || distance >= best) return;
      best = distance;
      found = star;
    });
    return found;
  }

  function nodeAt(x, y) {
    if (usingAgentMap()) return null;
    var found = null;
    var best = Infinity;
    nodes.forEach(function (node) {
      if (!isVisible(node)) return;
      var point = toScreen(node.x, node.y);
      var dx = x - point.x;
      var dy = y - point.y;
      var distance = Math.sqrt(dx * dx + dy * dy);
      var limit = Math.max(32, node.r * 6 + 14);
      var hit =
        distance <= limit ||
        (node.role === "changed" && labelContains(node, point, x, y));
      if (!hit || distance >= best) return;
      best = distance;
      found = node;
    });
    return found;
  }

  function labelContains(node, point, x, y) {
    var mapFont = "12px ui-monospace, monospace";
    var width =
      mapMode === "map"
        ? labelPixelWidth(trimName(node.name), mapFont)
        : Math.min(168, trimName(node.name).length * 7.2);
    if (mapMode === "map") {
      var mapX = point.x + node.r + 10;
      var mapY = point.y + 4;
      return (
        x >= mapX - 8 &&
        x <= mapX + width + 8 &&
        y >= mapY - 16 &&
        y <= mapY + 8
      );
    }
    var anchor = fileAnchor(node);
    var dx = point.x - anchor.x;
    var dy = point.y - anchor.y;
    var length = Math.sqrt(dx * dx + dy * dy) || 1;
    var labelX = point.x + (dx / length) * (node.r + 10);
    var labelY = point.y + (dy / length) * (node.r + 10) + 4;
    var left = dx < 0 ? labelX - width : labelX;
    return (
      x >= left - 8 &&
      x <= left + width + 8 &&
      y >= labelY - 16 &&
      y <= labelY + 8
    );
  }

  function showTip(node, x, y) {
    if (!tip) return;
    if (!node) {
      tip.hidden = true;
      return;
    }
    tip.hidden = false;
    var width = canvas.clientWidth;
    var left = x + 14;
    if (left > width - 280) left = Math.max(8, x - 280);
    tip.style.left = left + "px";
    tip.style.top = Math.max(8, y + 14) + "px";
    if (node.label && node.paths !== undefined) {
      var bits = [node.label];
      if (node.finding) {
        var linked = findingsForMapStar(node);
        bits.push(
          linked.length
            ? "cusp · " + linked[0].id + " " + linked[0].severity
            : "cusp",
        );
      }
      if (node.paths && node.paths.length) bits.push(node.paths.join(", "));
      tip.textContent = bits.join(" · ");
      return;
    }
    var cusp =
      node.findings.length > 0
        ? " · " + node.findings[0].id + " " + node.findings[0].severity
        : "";
    tip.textContent = node.name + " · " + node.path + ":" + node.line + cusp;
  }

  function openPanel(name) {
    var tabs = document.querySelectorAll(".aside-tabs [data-panel]");
    var panels = document.querySelectorAll('.aside-panels [role="tabpanel"]');
    tabs.forEach(function (tab) {
      var on = tab.getAttribute("data-panel") === name;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    panels.forEach(function (panel) {
      var on = panel.id === "panel-" + name;
      panel.hidden = !on;
    });
  }

  function revealLensDetail() {
    openPanel("lens");
    if (!detail) return;
    var target =
      detail.querySelector(".diff-review .is-mark") ||
      detail.querySelector(".diff-review") ||
      detail;
    if (target && target.scrollIntoView) {
      target.scrollIntoView({
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
    }
    var panels = document.querySelector(".aside-panels");
    if (panels && detail.getBoundingClientRect) {
      var top =
        detail.getBoundingClientRect().top -
        panels.getBoundingClientRect().top +
        panels.scrollTop;
      panels.scrollTop = Math.max(0, top - 12);
    }
  }

  function showMapDetail(star) {
    if (!detail) return;
    detail.textContent = "";
    document.querySelectorAll("[data-index]").forEach(function (button) {
      button.classList.remove("is-on");
    });
    if (!star) {
      addText("p", "Lens", "eyebrow");
      addText(
        "p",
        "Select a mindmap star. Click it again, or the empty sky, to clear it.",
      );
      return;
    }
    addText("p", star.finding ? "cusp · change map" : "change map", "eyebrow");
    addText("h2", star.label);
    if (star.detail) addText("p", star.detail);
    if (star.finding) {
      var matched = findingsForMapStar(star);
      if (matched.length)
        matched.forEach(function (finding) {
          renderMapCuspLens(star, finding);
        });
      else
        addText(
          "p",
          "This map star is marked as a cusp, but no ranked finding matches its label.",
          "quiet",
        );
    }
    if (star.paths && star.paths.length)
      renderMapPaths(star.paths, star.symbols || []);
    if (star.symbols && star.symbols.length)
      addText("p", "Symbols · " + star.symbols.join(", "));
  }

  function mapStarByLabel(label) {
    var hit = null;
    mapStars.forEach(function (item) {
      if (item.label === label) hit = item;
    });
    return hit;
  }

  function selectMapStar(star) {
    selectedMap = star;
    selected = null;
    showMapDetail(star);
    revealLensDetail();
    scheduleDraw();
  }

  function renderMapCuspLens(star, finding) {
    var section = document.createElement("section");
    section.className = "map-cusp-lens sev-" + (finding.severity || "medium");
    section.setAttribute("aria-label", "Cusp on change map");

    if (star.breadcrumb && star.breadcrumb.length) {
      var crumb = document.createElement("p");
      crumb.className = "map-cusp-crumb";
      crumb.textContent = star.breadcrumb.join(" › ");
      section.appendChild(crumb);
    }

    addChildText(
      section,
      "p",
      "This story step is filed as a cusp. Issue and fix live under Findings; use Sky for the diff.",
      "map-cusp-hint quiet",
    );

    var head = document.createElement("div");
    head.className = "map-cusp-head";
    var id = document.createElement("span");
    id.className = "map-cusp-id";
    id.textContent = finding.id;
    var sev = document.createElement("span");
    sev.className = "map-cusp-sev";
    sev.textContent = finding.severity || "";
    head.appendChild(id);
    head.appendChild(sev);
    if (finding.category) {
      var cat = document.createElement("span");
      cat.className = "map-cusp-cat";
      cat.textContent = finding.category;
      head.appendChild(cat);
    }
    if (finding.returned && finding.returnedFromHead) {
      var returned = document.createElement("span");
      returned.className = "alert-returned";
      returned.textContent =
        "Returned · " + String(finding.returnedFromHead).slice(0, 7);
      head.appendChild(returned);
    }
    section.appendChild(head);

    var summary = (finding.summary || "").trim();
    if (
      summary &&
      mindmapCuspKey(summary) !== mindmapCuspKey(star.label || "")
    ) {
      var lead = document.createElement("p");
      lead.className = "map-cusp-lead";
      lead.textContent = summary;
      section.appendChild(lead);
    }

    if (finding.quote) {
      var quoteBlock = document.createElement("section");
      quoteBlock.className = "map-cusp-quote";
      var quoteTitle = document.createElement("h3");
      quoteTitle.textContent = "Evidence line";
      var quote = document.createElement("pre");
      quote.textContent = finding.quote;
      quoteBlock.appendChild(quoteTitle);
      quoteBlock.appendChild(quote);
      section.appendChild(quoteBlock);
    }

    if (star.flowPeers && star.flowPeers.length) {
      var peers = document.createElement("div");
      peers.className = "map-cusp-peers";
      var peersTitle = document.createElement("p");
      peersTitle.className = "map-cusp-label";
      peersTitle.textContent = "Nearby in this flow";
      peers.appendChild(peersTitle);
      star.flowPeers.forEach(function (peer) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "map-cusp-peer";
        button.textContent = peer;
        button.addEventListener("click", function () {
          var next = mapStarByLabel(peer);
          if (next) selectMapStar(next);
        });
        peers.appendChild(button);
      });
      section.appendChild(peers);
    }

    var paths = findingLocations(finding);
    var primary = paths[0];
    var tools = document.createElement("div");
    tools.className = "map-cusp-tools";
    if (primary && primary.path) {
      var sky = document.createElement("button");
      sky.type = "button";
      sky.className = "map-cusp-primary";
      sky.textContent = "Open code in Sky";
      sky.setAttribute("aria-label", "Open " + primary.path + " in Sky");
      sky.addEventListener("click", function () {
        var node = nodeForAlert(primary.path, Number(primary.line));
        if (node) focusNode(node);
      });
      tools.appendChild(sky);
    }
    var openFindings = document.createElement("button");
    openFindings.type = "button";
    openFindings.className = "alert-open-detail";
    openFindings.textContent = "Full cusp detail";
    openFindings.setAttribute(
      "aria-label",
      "Open full detail for " + finding.id + " in Findings",
    );
    openFindings.addEventListener("click", function () {
      openPanel("findings");
      openAlertDetail(finding.id);
    });
    tools.appendChild(openFindings);
    section.appendChild(tools);

    detail.appendChild(section);
  }

  function addChildText(parent, tag, text, className) {
    var el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    parent.appendChild(el);
    return el;
  }

  function nodeForMapPath(path, symbols) {
    var matches = nodes.filter(function (node) {
      return node.path === path;
    });
    var changed = matches.filter(function (node) {
      return node.role === "changed";
    });
    var pool = changed.length ? changed : matches;
    if (!pool.length) return null;
    if (symbols && symbols.length) {
      var named = pool.filter(function (node) {
        return symbols.indexOf(node.name) !== -1;
      });
      if (named.length) pool = named;
    }
    var nonFile = pool.filter(function (node) {
      return node.kind !== "file";
    });
    return (nonFile.length ? nonFile : pool)[0];
  }

  function openMapPath(path, symbols) {
    var node = nodeForMapPath(path, symbols);
    if (!node) return;
    focusNode(node);
  }

  function renderMapPaths(paths, symbols) {
    var list = document.createElement("div");
    list.className = "map-paths";
    paths.forEach(function (path) {
      var node = nodeForMapPath(path, symbols);
      if (!node) {
        var plain = document.createElement("p");
        plain.className = "mono";
        plain.textContent = path;
        list.appendChild(plain);
        return;
      }
      var button = document.createElement("button");
      button.type = "button";
      button.className = "alert-path";
      button.setAttribute("data-alert-path", path);
      button.setAttribute("aria-label", "Open " + path + " in Sky");
      button.textContent = path;
      button.addEventListener("click", function () {
        openMapPath(path, symbols);
      });
      list.appendChild(button);
    });
    detail.appendChild(list);
  }

  function showDetail(node) {
    if (!detail) return;
    detail.textContent = "";
    document.querySelectorAll("[data-index]").forEach(function (button) {
      button.classList.toggle(
        "is-on",
        node ? Number(button.getAttribute("data-index")) === node.index : false,
      );
    });
    if (!node) {
      addText("p", "Lens", "eyebrow");
      addText(
        "p",
        usingAgentMap()
          ? "Select a mindmap star. Click it again, or the empty sky, to clear it."
          : "Select a star. Click it again, or the empty sky, to clear it.",
      );
      return;
    }
    addText("p", node.kind + " · " + node.spectral, "eyebrow");
    addText("h2", node.name);
    addText("p", node.path + ":" + node.line, "mono");
    if (node.signature) addText("p", node.signature);
    addText(
      "p",
      node.complexityDelta
        ? "Complexity " +
            node.complexity +
            " (" +
            signed(node.complexityDelta) +
            ")"
        : "Complexity " + node.complexity,
    );
    if (node.prs.length) addText("p", "PR " + node.prs.join(", "));
    node.findings.forEach(function (finding) {
      addText(
        "p",
        finding.id + " " + finding.severity + " — " + finding.description,
        "alert",
      );
    });
    renderReview(node);
  }

  function fileFor(path) {
    var found = null;
    (data.files || []).forEach(function (file) {
      if (file.path === path) found = file;
    });
    return found;
  }

  function renderReview(node) {
    var file = fileFor(node.path);
    var review = document.createElement("section");
    review.className = "diff-review";
    review.setAttribute("aria-label", "Review " + node.path);
    var head = document.createElement("div");
    head.className = "diff-head";
    var title = document.createElement("strong");
    title.textContent = node.path;
    head.appendChild(title);
    var stats = document.createElement("span");
    stats.className = "symbol-meta";
    var added = document.createElement("span");
    added.className = "add";
    added.textContent = "+" + (file ? file.additions || 0 : node.additions);
    var removed = document.createElement("span");
    removed.className = "del";
    removed.textContent = "−" + (file ? file.deletions || 0 : node.deletions);
    stats.appendChild(added);
    stats.appendChild(removed);
    head.appendChild(stats);
    review.appendChild(head);
    if (!file || file.binary || !file.patch) {
      var empty = document.createElement("p");
      empty.className = "diff-empty";
      empty.textContent =
        file && file.binary
          ? "Binary file. There is no text diff to review."
          : "No line diff is stored for this file.";
      review.appendChild(empty);
      detail.appendChild(review);
      if (node.excerpt) {
        var pre = document.createElement("pre");
        pre.textContent = node.excerpt;
        detail.appendChild(pre);
      }
      return;
    }
    if (file.partial) {
      var note = document.createElement("p");
      note.className = "diff-note";
      note.textContent =
        "Remote diff. This review shows the changed lines only.";
      review.appendChild(note);
    }
    var body = document.createElement("div");
    body.className = "diff-body";
    body.tabIndex = 0;
    body.setAttribute("aria-label", "Line changes in " + node.path);
    var table = document.createElement("table");
    table.className = "diff-table";
    parsePatch(file.patch).forEach(function (row) {
      var tr = document.createElement("tr");
      if (row.kind === "hunk") {
        tr.className = "hunk";
        var cell = document.createElement("td");
        cell.colSpan = 4;
        cell.textContent = row.text;
        tr.appendChild(cell);
        table.appendChild(tr);
        return;
      }
      tr.className = row.kind + (marksSymbol(row, node) ? " is-mark" : "");
      appendCell(tr, "ln", row.oldLine == null ? "" : String(row.oldLine));
      appendCell(tr, "ln", row.newLine == null ? "" : String(row.newLine));
      appendCell(
        tr,
        "sign",
        row.kind === "add" ? "+" : row.kind === "del" ? "-" : "",
      );
      appendCell(tr, "code", row.text);
      table.appendChild(tr);
    });
    body.appendChild(table);
    review.appendChild(body);
    detail.appendChild(review);
    var mark = table.querySelector(".is-mark");
    if (!mark) return;
    var top =
      mark.getBoundingClientRect().top -
      body.getBoundingClientRect().top +
      body.scrollTop;
    body.scrollTop = Math.max(0, top - 48);
  }

  function appendCell(row, className, text) {
    var cell = document.createElement("td");
    cell.className = className;
    cell.textContent = text;
    row.appendChild(cell);
  }

  function marksSymbol(row, node) {
    if (!node || node.kind === "file") return false;
    var removed = String(node.signature || "").indexOf("removed ") === 0;
    if (row.kind === "del") {
      var start = removed ? node.line : node.oldLine;
      var end = removed ? node.endLine : node.oldEndLine;
      if (!start || !end || row.oldLine == null) return false;
      return row.oldLine >= start && row.oldLine <= end;
    }
    if (removed || row.newLine == null) return false;
    return (
      row.newLine >= node.line && row.newLine <= (node.endLine || node.line)
    );
  }

  function parsePatch(patch) {
    var rows = [];
    var oldLine = 0;
    var newLine = 0;
    var inHunk = false;
    String(patch || "")
      .split(/\r?\n/)
      .forEach(function (line) {
        var hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        if (hunk) {
          oldLine = Number(hunk[1]);
          newLine = Number(hunk[2]);
          inHunk = true;
          rows.push({ kind: "hunk", text: line });
          return;
        }
        if (!inHunk || line.charAt(0) === "\\") return;
        if (
          line.indexOf("diff --git ") === 0 ||
          line.indexOf("index ") === 0 ||
          line.indexOf("--- ") === 0 ||
          line.indexOf("+++ ") === 0 ||
          line.indexOf("new file ") === 0 ||
          line.indexOf("deleted file ") === 0 ||
          line.indexOf("rename ") === 0 ||
          line.indexOf("similarity ") === 0 ||
          line.indexOf("old mode ") === 0 ||
          line.indexOf("new mode ") === 0
        ) {
          inHunk = false;
          return;
        }
        if (line.charAt(0) === "+") {
          rows.push({
            kind: "add",
            oldLine: null,
            newLine: newLine,
            text: line.slice(1),
          });
          newLine += 1;
          return;
        }
        if (line.charAt(0) === "-") {
          rows.push({
            kind: "del",
            oldLine: oldLine,
            newLine: null,
            text: line.slice(1),
          });
          oldLine += 1;
          return;
        }
        if (line.charAt(0) === " ") {
          rows.push({
            kind: "ctx",
            oldLine: oldLine,
            newLine: newLine,
            text: line.slice(1),
          });
          oldLine += 1;
          newLine += 1;
        }
      });
    return rows;
  }

  function addText(tag, text, className) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    detail.appendChild(element);
  }

  function signed(value) {
    if (value > 0) return "+" + value;
    if (value < 0) return String(value);
    return "+0";
  }

  function localPoint(event) {
    var bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function zoom(factor, screenX, screenY) {
    var width = canvas.clientWidth || 1;
    var height = canvas.clientHeight || 1;
    var originX = typeof screenX === "number" ? screenX : width / 2;
    var originY = typeof screenY === "number" ? screenY : height / 2;
    var before = toWorld(originX, originY);
    var next = Math.max(minZoomScale(), Math.min(2.8, camera.scale * factor));
    if (next === camera.scale) return;
    camera.scale = next;
    camera.x = (originX - width / 2) / camera.scale - before.x;
    camera.y = (originY - height / 2) / camera.scale - before.y;
    moved = true;
    scheduleDraw();
  }

  function focusNode(node) {
    if (mapMode !== "sky") setMapMode("sky");
    selected = node;
    selectedMap = null;
    showDetail(node);
    revealLensDetail();
    moved = true;
    camera.x = -node.x;
    camera.y = -node.y;
    if (camera.scale < 1) camera.scale = 1;
    scheduleDraw();
  }

  function nodeForAlert(path, line) {
    var matches = nodes.filter(function (node) {
      return node.path === path;
    });
    var changed = matches.filter(function (node) {
      return node.role === "changed";
    });
    var pool = changed.length ? changed : matches;
    if (!pool.length) return null;
    if (typeof line !== "number" || isNaN(line)) return pool[0];
    return pool.reduce(function (best, node) {
      return Math.abs(node.line - line) < Math.abs(best.line - line)
        ? node
        : best;
    }, pool[0]);
  }

  function setCanvasCursor(pointing) {
    if (pan) canvas.style.cursor = "grabbing";
    else if (spaceDown) canvas.style.cursor = "grab";
    else if (pointing) canvas.style.cursor = "pointer";
    else canvas.style.cursor = "grab";
  }

  function panCamera(dx, dy) {
    moved = true;
    camera.x += dx / camera.scale;
    camera.y += dy / camera.scale;
    scheduleDraw();
  }

  canvas.addEventListener("mousemove", function (event) {
    var point = localPoint(event);
    if (
      down &&
      (Math.abs(point.x - down.x) > 4 || Math.abs(point.y - down.y) > 4)
    )
      down.moved = true;
    if (drag) {
      var world = toWorld(point.x, point.y);
      drag.node.x = world.x + drag.dx;
      drag.node.y = world.y + drag.dy;
      scheduleDraw();
      return;
    }
    if (pan) {
      panCamera(point.x - pan.x, point.y - pan.y);
      pan.x = point.x;
      pan.y = point.y;
      setCanvasCursor(false);
      return;
    }
    if (usingAgentMap()) {
      var nextMap = mapStarAt(point.x, point.y);
      if (nextMap !== hoverMap) {
        hoverMap = nextMap;
        setCanvasCursor(Boolean(hoverMap) && !spaceDown);
        scheduleDraw();
      } else setCanvasCursor(Boolean(hoverMap) && !spaceDown);
      showTip(hoverMap, point.x, point.y);
      return;
    }
    var next = nodeAt(point.x, point.y);
    if (next !== hover) {
      hover = next;
      setCanvasCursor(Boolean(hover) && !spaceDown);
      scheduleDraw();
    } else setCanvasCursor(Boolean(hover) && !spaceDown);
    showTip(hover, point.x, point.y);
  });

  canvas.addEventListener("mousedown", function (event) {
    var point = localPoint(event);
    if (usingAgentMap()) {
      var star = mapStarAt(point.x, point.y);
      down = {
        x: point.x,
        y: point.y,
        node: null,
        map: spaceDown ? null : star,
        wasMap: selectedMap,
        moved: false,
      };
      if (spaceDown || event.button === 1 || !star) {
        pan = { x: point.x, y: point.y };
        setCanvasCursor(false);
        return;
      }
      var mapWorld = toWorld(point.x, point.y);
      drag = {
        node: star,
        dx: star.x - mapWorld.x,
        dy: star.y - mapWorld.y,
      };
      if (selectedMap !== star) {
        selectedMap = star;
        selected = null;
        showMapDetail(star);
        revealLensDetail();
        scheduleDraw();
      }
      return;
    }
    var node = nodeAt(point.x, point.y);
    down = {
      x: point.x,
      y: point.y,
      node: spaceDown ? null : node,
      was: selected,
      moved: false,
    };
    if (spaceDown || event.button === 1 || !node) {
      pan = { x: point.x, y: point.y };
      setCanvasCursor(false);
      return;
    }
    var world = toWorld(point.x, point.y);
    drag = { node: node, dx: node.x - world.x, dy: node.y - world.y };
    if (selected !== node) {
      selected = node;
      selectedMap = null;
      showDetail(node);
      revealLensDetail();
      scheduleDraw();
    }
  });

  canvas.addEventListener("mouseleave", function () {
    setCanvasCursor(false);
    if (hover || hoverMap) {
      hover = null;
      hoverMap = null;
      scheduleDraw();
    }
    if (tip) tip.hidden = true;
  });

  window.addEventListener("mouseup", function () {
    if (down && !down.moved && !spaceDown) {
      if (usingAgentMap()) {
        var sameMap = down.map && down.wasMap === down.map;
        if (sameMap || (!down.map && selectedMap)) {
          selectedMap = null;
          showMapDetail(null);
          scheduleDraw();
        }
      } else {
        var sameStar = down.node && down.was === down.node;
        if (sameStar || (!down.node && selected)) {
          selected = null;
          showDetail(null);
          scheduleDraw();
        }
      }
    }
    drag = null;
    pan = null;
    down = null;
    setCanvasCursor(Boolean(usingAgentMap() ? hoverMap : hover) && !spaceDown);
  });

  canvas.addEventListener(
    "wheel",
    function (event) {
      event.preventDefault();
      var point = localPoint(event);
      if (event.ctrlKey || event.metaKey) {
        var factor = event.deltaY > 0 ? 0.92 : 1.08;
        if (Math.abs(event.deltaY) > 40)
          factor = event.deltaY > 0 ? 0.85 : 1.18;
        zoom(factor, point.x, point.y);
        return;
      }
      var dx = 0;
      var dy = 0;
      if (event.shiftKey) {
        dx = event.deltaX !== 0 ? event.deltaX : event.deltaY;
      } else {
        dx = event.deltaX;
        dy = event.deltaY;
      }
      if (dx === 0 && dy === 0) return;
      panCamera(-dx, -dy);
    },
    { passive: false },
  );

  window.addEventListener("keydown", function (event) {
    if (event.code !== "Space" && event.key !== " ") return;
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))
      return;
    if (!spaceDown) {
      spaceDown = true;
      setCanvasCursor(Boolean(hover));
    }
    if (event.target === sky || event.target === canvas) event.preventDefault();
  });

  window.addEventListener("keyup", function (event) {
    if (event.code !== "Space" && event.key !== " ") return;
    spaceDown = false;
    if (!pan) setCanvasCursor(Boolean(hover));
  });

  sky.addEventListener("keydown", function (event) {
    var step = 48 / camera.scale;
    if (event.key === "ArrowLeft") camera.x += step;
    else if (event.key === "ArrowRight") camera.x -= step;
    else if (event.key === "ArrowUp") camera.y += step;
    else if (event.key === "ArrowDown") camera.y -= step;
    else if (event.key === "+" || event.key === "=") zoom(1.12);
    else if (event.key === "-" || event.key === "_") zoom(0.9);
    else if (event.key === "Escape") {
      if (!selected) return;
      selected = null;
      showDetail(null);
      event.preventDefault();
      scheduleDraw();
      return;
    } else if (event.key === "0") {
      moved = false;
      fitCamera();
    } else return;
    moved = event.key !== "0";
    event.preventDefault();
    scheduleDraw();
  });

  var lensIn = document.getElementById("lens-in");
  var lensOut = document.getElementById("lens-out");
  var lensFit = document.getElementById("lens-fit");
  var mapMind = document.getElementById("map-mind");
  var mapSky = document.getElementById("map-sky");
  var mapHint = document.getElementById("map-hint");
  function setMapMode(mode) {
    if (mode !== "map" && mode !== "sky") return;
    if (mapMode === mode) return;
    mapMode = mode;
    if (mapMind) {
      mapMind.classList.toggle("is-on", mode === "map");
      mapMind.setAttribute("aria-pressed", mode === "map" ? "true" : "false");
    }
    if (mapSky) {
      mapSky.classList.toggle("is-on", mode === "sky");
      mapSky.setAttribute("aria-pressed", mode === "sky" ? "true" : "false");
    }
    if (mapHint) {
      mapHint.textContent =
        mode === "map"
          ? usingAgentMap() || activeMindmap()
            ? "Map: agent change mindmap · orange = cusp. Scroll pans · Shift+scroll sideways · Ctrl/⌘+scroll zooms · Space+drag pans."
            : "Map: AST fallback until the review writes a mindmap. Scroll pans · Shift+scroll sideways · Ctrl/⌘+scroll zooms · Space+drag pans."
          : "Sky: orbital constellation · Cloud = directory. Violet = group. Orange = finding. Scroll pans · Shift+scroll sideways · Ctrl/⌘+scroll zooms · Space+drag pans.";
    }
    moved = false;
    layout();
    fitCamera();
    scheduleDraw();
  }
  if (mapMind)
    mapMind.addEventListener("click", function () {
      setMapMode("map");
    });
  if (mapSky)
    mapSky.addEventListener("click", function () {
      setMapMode("sky");
    });
  if (lensIn)
    lensIn.addEventListener("click", function () {
      zoom(1.15);
    });
  if (lensOut)
    lensOut.addEventListener("click", function () {
      zoom(0.87);
    });
  if (lensFit)
    lensFit.addEventListener("click", function () {
      moved = false;
      fitCamera();
      scheduleDraw();
    });

  var reviewPanel = document.getElementById("review-panel");
  var summaryPanel = document.getElementById("summary-panel");
  var impactPanel = document.getElementById("impact-panel");
  var alertsPanel = document.getElementById("alerts-panel");
  var unitFold = document.getElementById("unit-fold");
  var unitsById = {};
  var impactByUnit = {};
  function refreshUnitIndexes() {
    unitsById = {};
    (data.units || []).forEach(function (unit) {
      unitsById[unit.id] = unit;
    });
    impactByUnit = {};
    ((data.impact && data.impact.byUnit) || []).forEach(function (unit) {
      impactByUnit[unit.unitId] = unit;
    });
  }
  refreshUnitIndexes();

  function verdictLabel(verdict) {
    if (verdict === "passed") return "Passed";
    if (verdict === "review") return "Review";
    return "Fix first";
  }

  function clampScore(value) {
    return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function astroidPath(cx, cy, maxR, right, top, left, bottom) {
    var commands = [];
    var steps = 128;
    for (var index = 0; index <= steps; index += 1) {
      var turn = (index / steps) * Math.PI * 2;
      var cosine = Math.cos(turn);
      var sine = Math.sin(turn);
      var horizontal = (cosine >= 0 ? right : left) / 100;
      var vertical = (sine >= 0 ? bottom : top) / 100;
      var x =
        cx +
        Math.sign(cosine) * Math.pow(Math.abs(cosine), 3) * horizontal * maxR;
      var y =
        cy + Math.sign(sine) * Math.pow(Math.abs(sine), 3) * vertical * maxR;
      commands.push(
        (index === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1),
      );
    }
    return commands.join(" ") + " Z";
  }

  function scoreCardMarkup(score) {
    if (!score) return "";
    var label = verdictLabel(score.verdict);
    return (
      '<section class="verdict verdict-' +
      escapeHtml(score.verdict) +
      '" aria-label="Astroidal score ' +
      score.value +
      ", " +
      label +
      '"><p class="eyebrow">Astroidal score</p><p class="verdict-row"><b>' +
      score.value +
      '</b><span class="verdict-label">' +
      escapeHtml(label) +
      '</span></p><p class="quiet">' +
      escapeHtml(score.reason || "") +
      "</p></section>"
    );
  }

  function changeSummaryMarkup(summary) {
    if (!summary || !summary.headline)
      return '<p class="quiet" id="change-summary-empty">No change summary yet.</p>';
    var bullets =
      Array.isArray(summary.bullets) && summary.bullets.length > 0
        ? "<ul>" +
          summary.bullets
            .map(function (item) {
              return "<li>" + escapeHtml(item) + "</li>";
            })
            .join("") +
          "</ul>"
        : "";
    return (
      '<section class="change-summary" aria-label="Change summary"><h2>Changes</h2><p class="headline">' +
      escapeHtml(summary.headline) +
      "</p>" +
      bullets +
      "</section>"
    );
  }

  var axisBlend = {
    blast: { map: 75, agent: 25 },
    complexity: { map: 75, agent: 25 },
    security: { map: 55, agent: 45 },
    performance: { map: 70, agent: 30 },
  };

  function axisBreakdownDetail(axis, axisKey) {
    if (!axis) return "";
    var weights = axisBlend[axisKey] || { map: 75, agent: 25 };
    if (axis.agent == null || axis.agentRisk == null) {
      return "structural " + axis.map + " only (no reviewer confidence yet)";
    }
    return (
      weights.map +
      "% × structural " +
      axis.map +
      " + " +
      weights.agent +
      "% × uncertainty " +
      axis.agentRisk +
      " (reviewer confidence " +
      axis.agent +
      "%)"
    );
  }

  function axisBreakdownLine(label, axis, axisKey) {
    if (!axis) return "";
    return (
      "<p>" +
      label +
      " <span>" +
      axis.merged +
      "</span> — " +
      escapeHtml(axisBreakdownDetail(axis, axisKey)) +
      "</p>"
    );
  }

  function impactSurfaceMarkup(impact, complexityRaw, breakdown) {
    if (!impact) return "";
    var blast = clampScore(impact.blastRadius);
    var complexity = clampScore(impact.complexityDelta);
    var security = clampScore(impact.securityExposure);
    var performance = clampScore(impact.performanceImpact);
    var guide = astroidPath(160, 156, 108, 100, 100, 100, 100);
    var value = astroidPath(
      160,
      156,
      108,
      blast,
      complexity,
      security,
      performance,
    );
    var raw =
      typeof complexityRaw === "number"
        ? complexityRaw
        : typeof impact.complexityRaw === "number"
          ? impact.complexityRaw
          : 0;
    var explanation = breakdown
      ? '<div class="impact-breakdown" aria-label="Impact score breakdown">' +
        '<p class="impact-breakdown-lead">Each axis blends static map analysis with review uncertainty (100 − confidence). Low confidence can lift a score even when structural reads 0.</p>' +
        axisBreakdownLine("Blast", breakdown.blast, "blast") +
        axisBreakdownLine("Complexity", breakdown.complexity, "complexity") +
        axisBreakdownLine("Security", breakdown.security, "security") +
        axisBreakdownLine("Performance", breakdown.performance, "performance") +
        "</div>"
      : "";
    return (
      '<svg class="surface" viewBox="0 0 320 312" role="img" aria-label="Impact surface. Blast ' +
      blast +
      ". Complexity " +
      signed(raw) +
      ". Security " +
      security +
      ". Performance " +
      performance +
      '.">' +
      '<defs><radialGradient id="astroid-fill" cx="50%" cy="50%" r="65%"><stop offset="0%" stop-color="#7F00FF" stop-opacity="0.45" /><stop offset="78%" stop-color="#00F2FE" stop-opacity="0.16" /></radialGradient></defs>' +
      '<path class="guide" d="' +
      guide +
      '" />' +
      '<line class="axis" x1="160" y1="48" x2="160" y2="264" />' +
      '<line class="axis" x1="52" y1="156" x2="268" y2="156" />' +
      '<path class="value" d="' +
      value +
      '" fill="url(#astroid-fill)" />' +
      '<circle cx="' +
      (160 + (blast / 100) * 108).toFixed(1) +
      '" cy="156" r="3.5" fill="#00F2FE" />' +
      '<circle cx="160" cy="' +
      (156 - (complexity / 100) * 108).toFixed(1) +
      '" r="3.5" fill="#D2B4FF" />' +
      '<circle cx="' +
      (160 - (security / 100) * 108).toFixed(1) +
      '" cy="156" r="3.5" fill="#FFB020" />' +
      '<circle cx="160" cy="' +
      (156 + (performance / 100) * 108).toFixed(1) +
      '" r="3.5" fill="#9AF7FF" />' +
      '<text class="axis-name" x="160" y="22" text-anchor="middle">Complexity</text>' +
      '<text class="axis-value" x="160" y="40" text-anchor="middle" fill="#D2B4FF">' +
      signed(raw) +
      "</text>" +
      '<text class="axis-name" x="276" y="150" text-anchor="start">Blast</text>' +
      '<text class="axis-value" x="276" y="168" text-anchor="start" fill="#00F2FE">' +
      blast +
      "</text>" +
      '<text class="axis-name" x="44" y="150" text-anchor="end">Security</text>' +
      '<text class="axis-value" x="44" y="168" text-anchor="end" fill="#FFB020">' +
      security +
      "</text>" +
      '<text class="axis-name" x="160" y="286" text-anchor="middle">Performance</text>' +
      '<text class="axis-value" x="160" y="304" text-anchor="middle" fill="#9AF7FF">' +
      performance +
      "</text></svg>" +
      explanation
    );
  }

  var showAlertDetails = false;

  function alertPathButtons(finding) {
    return findingLocations(finding)
      .map(function (location) {
        var line =
          location.line == null || location.line === ""
            ? ""
            : ":" + location.line;
        var symbol = location.symbol
          ? " (" + escapeHtml(location.symbol) + ")"
          : "";
        var label =
          location.path +
          line +
          (location.symbol ? " (" + location.symbol + ")" : "");
        return (
          '<button type="button" class="alert-path" data-alert-path="' +
          escapeHtml(location.path) +
          '" data-alert-line="' +
          (location.line == null ? "" : location.line) +
          '" data-alert-id="' +
          escapeHtml(finding.id) +
          '" title="' +
          escapeHtml(label) +
          '" aria-label="Open ' +
          escapeHtml(location.path) +
          ' in the lens">' +
          escapeHtml(location.path) +
          line +
          symbol +
          "</button>"
        );
      })
      .join("");
  }

  function summaryWithReturned(finding) {
    var base = finding.summary || finding.description || "";
    if (!finding.returned || !finding.returnedFromHead) return base;
    return (
      "Returned (" + String(finding.returnedFromHead).slice(0, 7) + "). " + base
    );
  }

  function alertCardMarkup(finding) {
    var paths = alertPathButtons(finding);
    var lead = finding.summary || finding.description || "";
    var returned =
      finding.returned && finding.returnedFromHead
        ? '<span class="alert-returned">Returned · ' +
          escapeHtml(String(finding.returnedFromHead).slice(0, 7)) +
          "</span>"
        : "";
    return (
      '<article class="alert-card sev-' +
      escapeHtml(finding.severity) +
      '" id="alert-card-' +
      escapeHtml(finding.id) +
      '" aria-labelledby="alert-' +
      escapeHtml(finding.id) +
      '-id"><header class="alert-card-head"><span class="alert-card-id" id="alert-' +
      escapeHtml(finding.id) +
      '-id">' +
      escapeHtml(finding.id) +
      '</span><span class="sev">' +
      escapeHtml(finding.severity) +
      "</span>" +
      returned +
      '<span class="alert-card-pr">' +
      escapeHtml(finding.pr || "") +
      '</span></header><p class="alert-card-lead">' +
      escapeHtml(lead) +
      '</p><section class="alert-card-block"><h3>Issue</h3><p>' +
      escapeHtml(finding.description || "") +
      '</p></section><section class="alert-card-block"><h3>Recommendation</h3><p>' +
      escapeHtml(finding.recommendation || "") +
      '</p></section><section class="alert-card-paths"><h3>Path</h3>' +
      paths +
      "</section></article>"
    );
  }

  function alertsMarkup(list) {
    if (!list || list.length === 0)
      return '<p class="quiet">No cusp alerts on this map.</p>';
    var rows = list
      .map(function (finding) {
        return (
          '<tr class="sev-' +
          escapeHtml(finding.severity) +
          '"><td>' +
          escapeHtml(finding.id) +
          '</td><td class="sev">' +
          escapeHtml(finding.severity) +
          '</td><td class="summary">' +
          escapeHtml(summaryWithReturned(finding)) +
          '</td><td class="pr">' +
          escapeHtml(finding.pr || "") +
          '</td><td><button type="button" class="alert-open-detail" data-alert-open="' +
          escapeHtml(finding.id) +
          '" aria-label="Open detail for ' +
          escapeHtml(finding.id) +
          '">Detail</button></td></tr>'
        );
      })
      .join("");
    var cards = list.map(alertCardMarkup).join("");
    return (
      '<div class="alerts-wrap alerts' +
      (showAlertDetails ? " show-details" : "") +
      '" id="alerts-table-wrap"><div class="alerts-detail-nav"><button type="button" class="alerts-back-summary" id="alerts-back-summary">Summary list</button></div><div class="alerts-summary-view"><table class="alerts-table"><colgroup><col class="col-id"><col class="col-sev"><col class="col-summary"><col class="col-pr"><col class="col-open"></colgroup><thead><tr><th scope="col">ID</th><th scope="col">Severity</th><th scope="col" class="summary-col">Summary</th><th scope="col" class="pr-col">PR</th><th scope="col" class="open-col"><span class="sr">Detail</span></th></tr></thead><tbody>' +
      rows +
      '</tbody></table></div><div class="alerts-detail-view">' +
      cards +
      "</div></div>"
    );
  }

  function setAlertDetailMode(mode) {
    showAlertDetails = mode === "detail";
    var wrap = document.getElementById("alerts-table-wrap");
    if (wrap) wrap.classList.toggle("show-details", showAlertDetails);
    document.querySelectorAll(".alert-card-is-focus").forEach(function (card) {
      card.classList.remove("alert-card-is-focus");
    });
  }

  function scrollAlertCardIntoView(alertId) {
    if (!alertId) return;
    var card = document.getElementById("alert-card-" + alertId);
    var panel = document.querySelector(".aside-panels");
    if (!card || !panel) return;
    card.classList.add("alert-card-is-focus");
    var offset =
      card.getBoundingClientRect().top -
      panel.getBoundingClientRect().top +
      panel.scrollTop -
      12;
    panel.scrollTo({ top: Math.max(0, offset), behavior: "smooth" });
    window.setTimeout(function () {
      card.classList.remove("alert-card-is-focus");
    }, 2200);
  }

  function openAlertDetail(alertId) {
    setAlertDetailMode("detail");
    requestAnimationFrame(function () {
      scrollAlertCardIntoView(alertId);
    });
  }

  function bindAlertOpen(root) {
    if (!root) return;
    root.querySelectorAll("[data-alert-open]").forEach(function (button) {
      button.addEventListener("click", function () {
        openAlertDetail(button.getAttribute("data-alert-open") || "");
      });
    });
    var back = root.querySelector("#alerts-back-summary");
    if (back) {
      back.addEventListener("click", function () {
        setAlertDetailMode("summary");
      });
    }
  }

  function bindAlertPaths(root) {
    if (!root) return;
    root.querySelectorAll("[data-alert-path]").forEach(function (button) {
      button.addEventListener("click", function () {
        var line = Number(button.getAttribute("data-alert-line"));
        var node = nodeForAlert(
          button.getAttribute("data-alert-path") || "",
          line,
        );
        if (!node) return;
        focusNode(node);
      });
    });
  }

  function applyUnitPanel() {
    var unit = filter === "all" ? null : unitsById[filter];
    var score = unit && unit.score ? unit.score : data.score;
    var mapImpact =
      unit && impactByUnit[unit.id] ? impactByUnit[unit.id] : data.impact || {};
    var impact =
      score && score.impact
        ? score.impact
        : {
            blastRadius: mapImpact.blastRadius,
            complexityDelta: mapImpact.complexityDelta,
            securityExposure: mapImpact.securityExposure,
            performanceImpact: mapImpact.performanceImpact,
          };
    var breakdown = score && score.breakdown ? score.breakdown : null;
    var complexityRaw =
      typeof mapImpact.complexityRaw === "number"
        ? mapImpact.complexityRaw
        : data.impact && typeof data.impact.complexityRaw === "number"
          ? data.impact.complexityRaw
          : 0;
    var summary =
      unit && unit.changeSummary
        ? unit.changeSummary
        : data.changeSummary || null;
    var list =
      unit == null
        ? findings
        : findings.filter(function (finding) {
            return finding.pr === unit.label;
          });
    if (reviewPanel) reviewPanel.innerHTML = scoreCardMarkup(score);
    if (summaryPanel) summaryPanel.innerHTML = changeSummaryMarkup(summary);
    if (impactPanel)
      impactPanel.innerHTML = impactSurfaceMarkup(
        impact,
        complexityRaw,
        breakdown,
      );
    if (alertsPanel) {
      alertsPanel.innerHTML = alertsMarkup(list);
      bindAlertPaths(alertsPanel);
      bindAlertOpen(alertsPanel);
    }
    var findingsCount = document.getElementById("findings-count");
    if (findingsCount) {
      findingsCount.textContent = String(list.length);
      findingsCount.hidden = list.length === 0;
    }
    if (unitFold) unitFold.hidden = filter !== "all";
    applySymbolFilter();
  }

  setAlertDetailMode("summary");

  document.querySelectorAll(".aside-tabs [data-panel]").forEach(function (tab) {
    tab.addEventListener("click", function () {
      openPanel(tab.getAttribute("data-panel") || "score");
    });
  });

  function batchFilterButton(id, label, score, findingCount, pressed) {
    var verdict = score ? verdictLabel(score.verdict) : "";
    var scoreLine = score
      ? '<span class="batch-score">' +
        score.value +
        " · " +
        escapeHtml(verdict) +
        "</span>"
      : "";
    var findingLine =
      '<span class="batch-findings">' +
      findingCount +
      " finding" +
      (findingCount === 1 ? "" : "s") +
      "</span>";
    var verdictClass = score ? " verdict-" + score.verdict : "";
    var on = pressed ? " is-on" : "";
    var aria = score
      ? label +
        ", score " +
        score.value +
        ", " +
        verdict +
        ", " +
        findingCount +
        " findings"
      : label;
    return (
      '<button type="button" class="batch-unit' +
      verdictClass +
      on +
      '" data-filter="' +
      escapeHtml(id) +
      '" aria-pressed="' +
      (pressed ? "true" : "false") +
      '" aria-label="' +
      escapeHtml(aria) +
      '"><span class="batch-label">' +
      escapeHtml(label) +
      "</span>" +
      scoreLine +
      findingLine +
      "</button>"
    );
  }

  function renderBatchToolbar() {
    var batch = document.querySelector(".batch");
    if (!batch) return;
    var html = batchFilterButton(
      "all",
      "All",
      data.score,
      findings.length,
      filter === "all",
    );
    (data.units || []).forEach(function (unit) {
      var unitFindings = findings.filter(function (item) {
        return item.pr === unit.label;
      }).length;
      html += batchFilterButton(
        unit.id,
        unit.label,
        unit.score,
        unitFindings,
        filter === unit.id,
      );
    });
    batch.innerHTML = html;
    bindBatchFilters();
  }

  function bindBatchFilters() {
    document.querySelectorAll("[data-filter]").forEach(function (button) {
      button.addEventListener("click", function () {
        filter = button.getAttribute("data-filter") || "all";
        document.querySelectorAll("[data-filter]").forEach(function (item) {
          var on = item === button;
          item.classList.toggle("is-on", on);
          item.setAttribute("aria-pressed", on ? "true" : "false");
        });
        applyUnitPanel();
        if (mapMode === "map") {
          moved = false;
          layout();
          fitCamera();
        }
        scheduleDraw();
      });
    });
  }

  bindBatchFilters();

  function switchHistoryGraph(nextData) {
    data = nextData;
    scene = buildScene(data);
    findings = scene.findings;
    edges = scene.edges;
    nodes = scene.nodes;
    byId = scene.byId;
    refreshUnitIndexes();
    filter = "all";
    selected = null;
    hover = null;
    showDetail(null);
    setAlertDetailMode("summary");
    moved = false;
    resetPlacement();
    renderBatchToolbar();
    applyUnitPanel();
    layout();
    fitCamera();
    scheduleDraw();
  }

  var historyElement = document.getElementById("astroidal-history");
  if (historyElement && historyElement.textContent) {
    var historyIndex = JSON.parse(historyElement.textContent);
    var historyMap = {};
    (historyIndex.entries || []).forEach(function (entry) {
      if (entry && entry.id && entry.graph) historyMap[entry.id] = entry.graph;
    });
    var historyPicker = document.getElementById("history-picker");
    if (historyPicker) {
      historyPicker.addEventListener("change", function () {
        var id = historyPicker.value || "";
        var next = historyMap[id];
        if (!next) return;
        switchHistoryGraph(next);
      });
    }
  }

  document.querySelectorAll("[data-index]").forEach(function (button) {
    button.addEventListener("click", function () {
      var index = Number(button.getAttribute("data-index"));
      var node = nodes[index];
      if (!node) return;
      if (selected === node) {
        selected = null;
        showDetail(null);
        scheduleDraw();
        return;
      }
      focusNode(node);
    });
  });

  bindAlertPaths(alertsPanel || document);
  bindAlertOpen(alertsPanel || document);

  var symbolList = document.getElementById("symbol-list");
  var symbolTree = document.getElementById("symbol-tree");
  var viewList = document.getElementById("view-list");
  var viewTree = document.getElementById("view-tree");
  function setSymbolView(mode) {
    var treeOn = mode === "tree";
    if (symbolList) symbolList.hidden = treeOn;
    if (symbolTree) symbolTree.hidden = !treeOn;
    if (viewList) {
      viewList.classList.toggle("is-on", !treeOn);
      viewList.setAttribute("aria-pressed", treeOn ? "false" : "true");
    }
    if (viewTree) {
      viewTree.classList.toggle("is-on", treeOn);
      viewTree.setAttribute("aria-pressed", treeOn ? "true" : "false");
    }
    applySymbolFilter();
  }
  if (viewList)
    viewList.addEventListener("click", function () {
      setSymbolView("list");
    });
  if (viewTree)
    viewTree.addEventListener("click", function () {
      setSymbolView("tree");
    });

  var symbolFilter = document.getElementById("symbol-filter");
  var indexEmpty = document.getElementById("index-empty");
  function applySymbolFilter() {
    var query = symbolFilter ? symbolFilter.value.trim().toLowerCase() : "";
    document
      .querySelectorAll(".symbols [data-index]")
      .forEach(function (button) {
        var index = Number(button.getAttribute("data-index"));
        var node = nodes[index];
        var unitOk = !node || filter === "all" || isVisible(node);
        var haystack = (
          button.getAttribute("data-search") ||
          button.textContent ||
          ""
        ).toLowerCase();
        var queryOk = query.length === 0 || haystack.indexOf(query) !== -1;
        button.hidden = !(unitOk && queryOk);
      });
    document
      .querySelectorAll("#symbol-tree .tree-file")
      .forEach(function (item) {
        item.hidden = !item.querySelector("[data-index]:not([hidden])");
      });
    Array.prototype.slice
      .call(document.querySelectorAll("#symbol-tree details"))
      .reverse()
      .forEach(function (folder) {
        var visible = folder.querySelector("[data-index]:not([hidden])");
        if (folder.parentElement) folder.parentElement.hidden = !visible;
        if (query && visible) folder.open = true;
      });
    var active = symbolTree && !symbolTree.hidden ? symbolTree : symbolList;
    var shown = active
      ? active.querySelectorAll("[data-index]:not([hidden])").length
      : 0;
    if (indexEmpty) indexEmpty.hidden = query.length === 0 || shown !== 0;
  }
  if (symbolFilter) symbolFilter.addEventListener("input", applySymbolFilter);

  (function bindAsideResize() {
    var split = document.getElementById("aside-split");
    var main = document.querySelector("main");
    if (!split || !main) return;
    var storageKey = "astroidal-aside-width";
    var minAside = 280;
    var minSky = 240;
    var saved = Number(window.localStorage && localStorage.getItem(storageKey));
    if (Number.isFinite(saved) && saved >= minAside)
      main.style.setProperty("--aside-width", Math.round(saved) + "px");
    var dragState = null;
    function clampWidth(width) {
      var total = main.getBoundingClientRect().width;
      var maxAside = Math.max(minAside, total - minSky - 8);
      return Math.max(minAside, Math.min(maxAside, width));
    }
    function applyWidth(width) {
      var next = clampWidth(width);
      main.style.setProperty("--aside-width", Math.round(next) + "px");
      return next;
    }
    split.addEventListener("pointerdown", function (event) {
      if (window.matchMedia && window.matchMedia("(max-width: 860px)").matches)
        return;
      event.preventDefault();
      var aside = document.getElementById("review-aside");
      dragState = {
        startX: event.clientX,
        startWidth: aside ? aside.getBoundingClientRect().width : 480,
      };
      document.body.classList.add("is-resizing");
      split.setPointerCapture(event.pointerId);
    });
    split.addEventListener("pointermove", function (event) {
      if (!dragState) return;
      var delta = dragState.startX - event.clientX;
      applyWidth(dragState.startWidth + delta);
      resize();
    });
    function endDrag(event) {
      if (!dragState) return;
      var aside = document.getElementById("review-aside");
      var width = aside ? aside.getBoundingClientRect().width : 0;
      if (width > 0 && window.localStorage)
        localStorage.setItem(storageKey, String(Math.round(width)));
      dragState = null;
      document.body.classList.remove("is-resizing");
      if (event && split.hasPointerCapture(event.pointerId))
        split.releasePointerCapture(event.pointerId);
      resize();
    }
    split.addEventListener("pointerup", endDrag);
    split.addEventListener("pointercancel", endDrag);
    split.addEventListener("keydown", function (event) {
      var step = event.shiftKey ? 48 : 16;
      var aside = document.getElementById("review-aside");
      var current = aside ? aside.getBoundingClientRect().width : 480;
      if (event.key === "ArrowLeft") {
        applyWidth(current + step);
        event.preventDefault();
        resize();
      } else if (event.key === "ArrowRight") {
        applyWidth(current - step);
        event.preventDefault();
        resize();
      }
    });
  })();

  window.addEventListener("resize", resize);
  showDetail(null);
  resize();

  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      var value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }
})();
