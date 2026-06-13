const AGO_BASE = "https://www.arcgis.com/sharing/rest";
const HUB_DOMAIN_SERVICE_BASE = "https://hub.arcgis.com/utilities/domains";

const form = document.getElementById("sitemap-form");
const siteInputEl = document.getElementById("site-input");
const tokenEl = document.getElementById("token");
const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const sitemapEl = document.getElementById("sitemap");
const graphEl = document.getElementById("graph");
const sitesGraphEl = document.getElementById("sites-graph");
const tabButtons = Array.from(document.querySelectorAll(".tab-button"));
const tabPanels = Array.from(document.querySelectorAll(".tab-panel"));
const SITE_QUERY_PARAM = "site";

const setStatus = (message, isError = false) => {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
};

const clearOutput = () => {
  summaryEl.textContent = "";
  sitemapEl.innerHTML = "";
  graphEl.innerHTML = "";
  sitesGraphEl.innerHTML = "";
};

const buildUrl = (path, params = {}) => {
  const url = new URL(`${AGO_BASE}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value) {
      url.searchParams.set(key, value);
    }
  });
  return url.toString();
};

const fetchJson = async (path, params) => {
  let response;

  try {
    response = await fetch(buildUrl(path, params));
  } catch (error) {
    throw new Error("Unable to reach ArcGIS Online.");
  }

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  const data = await response.json();
  if (data?.error) {
    throw new Error(data.error.message || "ArcGIS request failed");
  }
  return data;
};

const fetchDomainJson = async (domain) => {
  let response;

  try {
    response = await fetch(
      `${HUB_DOMAIN_SERVICE_BASE}/${encodeURIComponent(domain)}`
    );
  } catch (error) {
    throw new Error("Unable to reach the Hub domains service.");
  }

  if (!response.ok) {
    throw new Error(`Unable to resolve domain: ${response.status}`);
  }

  const data = await response.json();
  if (data?.error) {
    throw new Error(data.error.message || "Hub domain lookup failed");
  }

  return data;
};

const normalizeDomainInput = (value) => {
  if (!value) return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const candidate = /^[a-z]+:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || !host.includes(".")) {
      return null;
    }
    return host;
  } catch (error) {
    return null;
  }
};

const resolveDomainItemId = (data) => {
  return (
    data?.site?.itemId ||
    data?.site?.id ||
    data?.siteId ||
    data?.item?.id ||
    data?.itemId ||
    data?.id ||
    null
  );
};

const resolveInput = async (value) => {
  const trimmed = value.trim();
  const domain = normalizeDomainInput(trimmed);

  if (!domain) {
    return {
      itemId: trimmed,
      summary: `Item ID: ${trimmed}`,
    };
  }

  setStatus(`Resolving ${domain}...`);
  const domainData = await fetchDomainJson(domain);
  const itemId = resolveDomainItemId(domainData);

  if (!itemId) {
    throw new Error("The Hub domains service did not return an item id.");
  }

  return {
    itemId,
    summary: `Domain: ${domain} · Resolved item ID: ${itemId}`,
  };
};

const resolveCatalog = (data) => {
  if (!data) return null;
  return (
    data.catalog ||
    data.values?.catalog ||
    data.configuration?.catalog ||
    data.values?.configuration?.catalog ||
    null
  );
};

const resolveCatalogV2 = (data) => {
  if (!data) return null;
  return (
    data.catalogV2 ||
    data.values?.catalogV2 ||
    data.configuration?.catalogV2 ||
    data.values?.configuration?.catalogV2 ||
    null
  );
};

const resolveSiteId = (data) => {
  return (
    data?.values?.siteId ||
    data?.siteId ||
    data?.values?.site?.itemId ||
    data?.values?.site?.id ||
    null
  );
};

const resolveSiteIds = (item, data) => {
  const ids = new Set();
  const siteId = resolveSiteId(data);

  if (siteId) {
    ids.add(siteId);
  }

  if (item?.type?.toLowerCase().includes("hub site") && item?.id) {
    ids.add(item.id);
  }

  const catalogs = data?.catalogs || data?.values?.catalogs;
  if (Array.isArray(catalogs)) {
    catalogs.forEach((id) => ids.add(id));
  }

  const catalogV2 = resolveCatalogV2(data);
  if (catalogV2?.collections?.length) {
    catalogV2.collections.forEach((collection) => {
      if (Array.isArray(collection?.include)) {
        collection.include.forEach((id) => ids.add(id));
      }
    });
  }

  return Array.from(ids).filter(Boolean);
};

const normalizeGroups = (catalog) => {
  if (!catalog) return [];
  const groups = catalog.groups || catalog?.data?.groups || catalog?.filters?.groups;
  if (Array.isArray(groups)) return groups;
  if (groups && typeof groups === "object") {
    return Object.values(groups);
  }
  return [];
};

const collectGroupIdsFromScope = (scope, ids) => {
  if (!scope?.filters?.length) return;
  scope.filters.forEach((filter) => {
    if (!filter?.predicates?.length) return;
    filter.predicates.forEach((predicate) => {
      const group = predicate?.group;
      if (!group) return;
      if (Array.isArray(group)) {
        group.forEach((id) => ids.add(id));
      } else if (typeof group === "string") {
        ids.add(group);
      }
    });
  });
};

const normalizeGroupsV2 = (catalogV2) => {
  if (!catalogV2) return [];
  const ids = new Set();

  if (catalogV2.scopes && typeof catalogV2.scopes === "object") {
    Object.values(catalogV2.scopes).forEach((scope) => {
      collectGroupIdsFromScope(scope, ids);
    });
  }

  if (Array.isArray(catalogV2.collections)) {
    catalogV2.collections.forEach((collection) => {
      collectGroupIdsFromScope(collection?.scope, ids);
    });
  }

  return Array.from(ids).map((id) => ({ id }));
};

const dedupeGroups = (groups) => {
  const seen = new Set();
  return groups.filter((group) => {
    const id = getGroupId(group);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};

const getGroupId = (group) => group?.id || group?.groupId || group?.value;

const renderEmpty = (message) => {
  sitemapEl.innerHTML = `<p class="empty">${message}</p>`;
  graphEl.innerHTML = `<p class="empty">${message}</p>`;
  sitesGraphEl.innerHTML = `<p class="empty">${message}</p>`;
};

const activateTab = (targetId) => {
  tabButtons.forEach((button) => {
    const isActive = button.dataset.target === targetId;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-selected", String(isActive));
  });
  tabPanels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === targetId);
  });
};

tabButtons.forEach((button) => {
  button.addEventListener("click", () => activateTab(button.dataset.target));
});

const renderGroup = (group, items) => {
  const groupId = getGroupId(group) || "";
  const title = group?.title || group?.name || "Untitled group";
  const link = groupId
    ? `https://www.arcgis.com/home/group.html?id=${groupId}`
    : "#";

  const groupEl = document.createElement("article");
  groupEl.className = "group";

  const header = document.createElement("div");
  header.innerHTML = `
    <h3><a href="${link}" target="_blank" rel="noopener">${title}</a></h3>
    <div class="group-meta">${groupId || "No group id"}</div>
  `;

  const itemsEl = document.createElement("div");
  itemsEl.className = "items";

  if (!items.length) {
    itemsEl.innerHTML = `<div class="empty">No items found for this group.</div>`;
  } else {
    items.forEach((item) => {
      const itemEl = document.createElement("div");
      itemEl.className = "item";
      const itemLink = `https://www.arcgis.com/home/item.html?id=${item.id}`;
      itemEl.innerHTML = `
        <a href="${itemLink}" target="_blank" rel="noopener">${item.title}</a>
        <span>${item.type}</span>
      `;
      itemsEl.appendChild(itemEl);
    });
  }

  groupEl.appendChild(header);
  groupEl.appendChild(itemsEl);
  sitemapEl.appendChild(groupEl);
};

const createSvgElement = (tag, attrs = {}) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      el.setAttribute(key, value);
    }
  });
  return el;
};

const renderGraph = (groupItems) => {
  if (!groupItems?.length) {
    graphEl.innerHTML = `<p class="empty">No groups available to render.</p>`;
    return;
  }

  const svgWidth = 900;
  const groupX = 160;
  const itemX = 620;
  const nodeWidth = 260;
  const nodeHeight = 32;
  const itemGap = 10;
  const groupGap = 24;
  const padding = 20;

  let currentY = padding;
  const nodes = [];
  const links = [];

  groupItems.forEach(({ group, items }) => {
    const groupId = getGroupId(group) || "";
    const title = group?.title || group?.name || "Untitled group";
    const groupNode = {
      id: `g-${groupId || title}`,
      label: title,
      meta: groupId,
      x: groupX,
      y: currentY,
      type: "group",
      link: groupId ? `https://www.arcgis.com/home/group.html?id=${groupId}` : null,
    };
    nodes.push(groupNode);

    if (!items?.length) {
      currentY += nodeHeight + groupGap;
      return;
    }

    items.forEach((item, idx) => {
      const y = currentY + idx * (nodeHeight + itemGap);
      nodes.push({
        id: item.id,
        label: item.title,
        meta: item.type,
        x: itemX,
        y,
        type: "item",
        link: `https://www.arcgis.com/home/item.html?id=${item.id}`,
      });
      links.push({
        from: groupNode,
        to: { x: itemX, y },
      });
    });

    const blockHeight =
      items.length * (nodeHeight + itemGap) - itemGap;
    currentY += Math.max(nodeHeight, blockHeight) + groupGap;
  });

  const svgHeight = Math.max(currentY + padding, 320);

  graphEl.innerHTML = "";
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${svgWidth} ${svgHeight}`,
    role: "img",
    "aria-label": "Sitemap graph",
  });

  links.forEach((link) => {
    const line = createSvgElement("line", {
      x1: link.from.x + nodeWidth,
      y1: link.from.y + nodeHeight / 2,
      x2: link.to.x,
      y2: link.to.y + nodeHeight / 2,
      stroke: "#c2c8d4",
      "stroke-width": 1.5,
    });
    svg.appendChild(line);
  });

  nodes.forEach((node) => {
    const group = createSvgElement("g");
    const fill = node.type === "group" ? "#2b6dff" : "#ffffff";
    const stroke = node.type === "group" ? "#2b6dff" : "#d0d5dd";
    const textColor = node.type === "group" ? "#ffffff" : "#1b1f24";

    const rect = createSvgElement("rect", {
      x: node.x,
      y: node.y,
      rx: 8,
      ry: 8,
      width: nodeWidth,
      height: nodeHeight,
      fill,
      stroke,
      "stroke-width": 1,
    });

    const label = createSvgElement("text", {
      x: node.x + 12,
      y: node.y + 20,
      fill: textColor,
      "font-size": 12,
      "font-family": "Inter, system-ui, sans-serif",
    });
    label.textContent = node.label;

    group.appendChild(rect);
    group.appendChild(label);

    if (node.meta) {
      const meta = createSvgElement("text", {
        x: node.x + 12,
        y: node.y + 30,
        fill: textColor,
        "font-size": 9,
        "font-family": "Inter, system-ui, sans-serif",
        opacity: node.type === "group" ? 0.8 : 0.6,
      });
      meta.textContent = node.meta;
      group.appendChild(meta);
    }

    if (node.link) {
      const link = createSvgElement("a", {
        href: node.link,
        target: "_blank",
        rel: "noopener",
      });
      link.appendChild(group);
      svg.appendChild(link);
    } else {
      svg.appendChild(group);
    }
  });

  graphEl.appendChild(svg);
};

const renderSitesGraph = (sites, groupTitleMap) => {
  if (!sites?.length) {
    sitesGraphEl.innerHTML =
      '<p class="empty">No related Hub sites were found in this catalog.</p>';
    return;
  }

  const siteX = 120;
  const groupX = 560;
  const nodeWidth = 280;
  const nodeHeight = 34;
  const rowGap = 14;
  const padding = 20;
  const svgWidth = 980;

  const groupCounts = new Map();
  sites.forEach((site) => {
    site.groups.forEach((groupId) => {
      groupCounts.set(groupId, (groupCounts.get(groupId) || 0) + 1);
    });
  });

  const groupIds = Array.from(groupCounts.keys()).sort((a, b) => {
    return (groupCounts.get(b) || 0) - (groupCounts.get(a) || 0);
  });

  const siteNodes = sites.map((site, index) => ({
    id: site.id,
    label: site.title || "Untitled site",
    meta: site.id,
    x: siteX,
    y: padding + index * (nodeHeight + rowGap),
    link: site.url || `https://www.arcgis.com/home/item.html?id=${site.id}`,
  }));

  const groupNodes = groupIds.map((groupId, index) => ({
    id: groupId,
    label: groupTitleMap.get(groupId) || "Group",
    meta: `Shared by ${groupCounts.get(groupId)} site(s)`,
    x: groupX,
    y: padding + index * (nodeHeight + rowGap),
    link: `https://www.arcgis.com/home/group.html?id=${groupId}`,
    shared: (groupCounts.get(groupId) || 0) > 1,
  }));

  const svgHeight = Math.max(
    padding + Math.max(siteNodes.length, groupNodes.length) * (nodeHeight + rowGap),
    360
  );

  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${svgWidth} ${svgHeight}`,
    role: "img",
    "aria-label": "Hub sites and shared groups graph",
  });

  sitesGraphEl.innerHTML = "";

  sites.forEach((site) => {
    const source = siteNodes.find((node) => node.id === site.id);
    if (!source) return;
    site.groups.forEach((groupId) => {
      const target = groupNodes.find((node) => node.id === groupId);
      if (!target) return;
      const line = createSvgElement("line", {
        x1: source.x + nodeWidth,
        y1: source.y + nodeHeight / 2,
        x2: target.x,
        y2: target.y + nodeHeight / 2,
        stroke: target.shared ? "#2b6dff" : "#c2c8d4",
        "stroke-width": target.shared ? 2 : 1,
        opacity: target.shared ? 0.9 : 0.6,
      });
      svg.appendChild(line);
    });
  });

  const renderNode = (node, variant) => {
    const group = createSvgElement("g");
    const fill = variant === "site" ? "#111827" : node.shared ? "#2b6dff" : "#ffffff";
    const stroke = variant === "site" ? "#111827" : node.shared ? "#2b6dff" : "#d0d5dd";
    const textColor = variant === "site" || node.shared ? "#ffffff" : "#1b1f24";

    const shape =
      variant === "site"
        ? createSvgElement("rect", {
            x: node.x,
            y: node.y,
            rx: 4,
            ry: 4,
            width: nodeWidth,
            height: nodeHeight,
            fill,
            stroke,
            "stroke-width": 1,
          })
        : createSvgElement("ellipse", {
            cx: node.x + nodeWidth / 2,
            cy: node.y + nodeHeight / 2,
            rx: nodeWidth / 2,
            ry: nodeHeight / 2,
            fill,
            stroke,
            "stroke-width": 1,
          });

    const label = createSvgElement("text", {
      x: node.x + 12,
      y: node.y + 20,
      fill: textColor,
      "font-size": 12,
      "font-family": "Inter, system-ui, sans-serif",
    });
    label.textContent = node.label;

    const meta = createSvgElement("text", {
      x: node.x + 12,
      y: node.y + 31,
      fill: textColor,
      "font-size": 9,
      "font-family": "Inter, system-ui, sans-serif",
      opacity: variant === "site" || node.shared ? 0.8 : 0.6,
    });
    meta.textContent = node.meta;

    group.appendChild(shape);
    group.appendChild(label);
    group.appendChild(meta);

    if (node.link) {
      const link = createSvgElement("a", {
        href: node.link,
        target: "_blank",
        rel: "noopener",
      });
      link.appendChild(group);
      svg.appendChild(link);
    } else {
      svg.appendChild(group);
    }
  };

  siteNodes.forEach((node) => renderNode(node, "site"));
  groupNodes.forEach((node) => renderNode(node, "group"));

  sitesGraphEl.appendChild(svg);
};

const loadSitesGraph = async (
  item,
  itemData,
  token,
  groupTitleMap,
  currentGroups
) => {
  const siteIds = resolveSiteIds(item, itemData);
  const primarySiteId = resolveSiteId(itemData) || item?.id;
  const resolvedGroups = currentGroups || [];

  const sites = [];

  if (primarySiteId) {
    try {
      const siteItem = await fetchJson(`/content/items/${primarySiteId}`, {
        f: "json",
        token,
      });
      sites.push({
        id: siteItem.id,
        title: siteItem.title,
        url: siteItem.url,
        groups: resolvedGroups,
      });
    } catch (error) {
      sites.push({
        id: primarySiteId,
        title: item?.title || "Current site",
        url: item?.url,
        groups: resolvedGroups,
      });
    }
  }

  const additionalIds = siteIds.filter((id) => id && id !== primarySiteId);

  const additionalSites = await Promise.all(
    additionalIds.map(async (siteId) => {
      try {
        const siteItem = await fetchJson(`/content/items/${siteId}`, {
          f: "json",
          token,
        });
        const siteData = await fetchJson(`/content/items/${siteId}/data`, {
          f: "json",
          token,
        });
        const catalog = resolveCatalog(siteData);
        const catalogV2 = resolveCatalogV2(siteData);
        const groups = dedupeGroups([
          ...normalizeGroups(catalog),
          ...normalizeGroupsV2(catalogV2),
        ])
          .map((group) => getGroupId(group))
          .filter(Boolean);

        return {
          id: siteItem.id,
          title: siteItem.title,
          url: siteItem.url,
          groups,
        };
      } catch (error) {
        return null;
      }
    })
  );

  sites.push(...additionalSites.filter(Boolean));

  if (!sites.length) {
    sitesGraphEl.innerHTML =
      '<p class="empty">No related Hub sites were found in this catalog.</p>';
    return;
  }

  renderSitesGraph(sites, groupTitleMap);
};

const loadSitemap = async (itemId, token, resolvedSummary = "") => {
  setStatus("Loading Hub Site Application item...");
  clearOutput();

  const item = await fetchJson(`/content/items/${itemId}`, {
    f: "json",
    token,
  });

  const itemData = await fetchJson(`/content/items/${itemId}/data`, {
    f: "json",
    token,
  });

  let catalog = resolveCatalog(itemData);
  let catalogV2 = resolveCatalogV2(itemData);

  if (!catalog) {
    const siteId = resolveSiteId(itemData);
    if (siteId) {
      setStatus("Loading site configuration...");
      const siteData = await fetchJson(`/content/items/${siteId}/data`, {
        f: "json",
        token,
      });
      catalog = resolveCatalog(siteData);
      catalogV2 = resolveCatalogV2(siteData);
    }
  }

  if (!catalog && !catalogV2) {
    renderEmpty(
      "No catalog configuration was found for this Hub Site Application."
    );
    summaryEl.textContent = [resolvedSummary, `Item: ${item.title} (${item.type})`]
      .filter(Boolean)
      .join(" · ");
    setStatus("Catalog not found.", true);
    return;
  }

  const groups = dedupeGroups([
    ...normalizeGroups(catalog),
    ...normalizeGroupsV2(catalogV2),
  ]).filter((group) => getGroupId(group));

  if (!groups.length) {
    renderEmpty("Catalog found, but it does not list any groups.");
    summaryEl.textContent = [resolvedSummary, `Item: ${item.title} (${item.type})`]
      .filter(Boolean)
      .join(" · ");
    setStatus("No groups in catalog.", true);
    return;
  }

  setStatus("Loading groups and items...");

  const groupItems = await Promise.all(
    groups.map(async (group) => {
      const groupId = getGroupId(group);
      let groupDetails = group;
      if (groupId && !group?.title && !group?.name) {
        try {
          const groupInfo = await fetchJson(`/community/groups/${groupId}`, {
            f: "json",
            token,
          });
          groupDetails = {
            ...group,
            title: groupInfo?.title || group?.title,
            name: groupInfo?.title || group?.name,
          };
        } catch (error) {
          groupDetails = group;
        }
      }
      const search = await fetchJson("/search", {
        f: "json",
        q: `group:${groupId}`,
        num: 100,
        token,
      });
      return { group: groupDetails, items: search.results || [] };
    })
  );

  const groupTitleMap = new Map(
    groupItems
      .map(({ group }) => [getGroupId(group), group?.title || group?.name])
      .filter(([id]) => id)
  );

  summaryEl.textContent = [
    resolvedSummary,
    `Item: ${item.title} (${item.type})`,
    `Groups: ${groupItems.length}`,
  ]
    .filter(Boolean)
    .join(" · ");

  sitemapEl.innerHTML = "";
  groupItems.forEach(({ group, items }) => renderGroup(group, items));
  renderGraph(groupItems);
  const currentGroupIds = groups.map((group) => getGroupId(group)).filter(Boolean);
  await loadSitesGraph(item, itemData, token, groupTitleMap, currentGroupIds);

  setStatus("Sitemap loaded.");
};

const updateSiteQuery = (siteInput) => {
  const url = new URL(window.location.href);
  if (siteInput) {
    url.searchParams.set(SITE_QUERY_PARAM, siteInput);
  } else {
    url.searchParams.delete(SITE_QUERY_PARAM);
  }
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
};

const submitSiteInput = async (siteInput, token) => {
  if (!siteInput) {
    setStatus("Please provide a Hub site domain or item id.", true);
    return;
  }

  updateSiteQuery(siteInput);
  const resolved = await resolveInput(siteInput);
  await loadSitemap(resolved.itemId, token, resolved.summary);
};

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const siteInput = siteInputEl.value.trim();
  const token = tokenEl.value.trim();

  try {
    await submitSiteInput(siteInput, token);
  } catch (error) {
    setStatus(error.message || "Unable to load sitemap.", true);
  }
});

const preloadSiteFromQuery = async () => {
  const siteInput = new URLSearchParams(window.location.search)
    .get(SITE_QUERY_PARAM)
    ?.trim();
  if (!siteInput) return;

  siteInputEl.value = siteInput;

  try {
    await submitSiteInput(siteInput, tokenEl.value.trim());
  } catch (error) {
    setStatus(error.message || "Unable to load sitemap.", true);
  }
};

preloadSiteFromQuery();
