// Zero-build frontend. All server data is rendered with textContent; no HTML strings from papers.

const state = {
	search: undefined,
	selected: new Set(),
	plan: undefined,
	executionId: undefined,
	source: undefined,
};

const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
	const response = await fetch(path, {
		credentials: "same-origin",
		...options,
		headers: {
			...(options.body === undefined ? {} : { "content-type": "application/json" }),
			...(options.headers ?? {}),
		},
	});
	const text = await response.text();
	let data;
	try {
		data = text.length === 0 ? undefined : JSON.parse(text);
	} catch {
		data = undefined;
	}
	if (!response.ok) {
		const error = new Error(data?.error ?? `Request failed (HTTP ${response.status})`);
		error.status = response.status;
		throw error;
	}
	return data;
}

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function clear(node) {
	while (node.firstChild) node.removeChild(node.firstChild);
}

function show(node, visible = true) {
	node.classList.toggle("hidden", !visible);
}

function formatBytes(bytes) {
	if (bytes === undefined) return "";
	const units = ["B", "KB", "MB", "GB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatAuthors(authors) {
	if (!Array.isArray(authors) || authors.length === 0) return "unknown authors";
	if (authors.length <= 6) return authors.join(", ");
	return `${authors.slice(0, 6).join(", ")}, et al.`;
}

async function boot() {
	const hash = location.hash.startsWith("#") ? location.hash.slice(1) : "";
	if (hash.length > 0) {
		history.replaceState(null, "", location.pathname);
	}
	const token = new URLSearchParams(hash).get("token");
	if (token) {
		try {
			await api("/api/auth", { method: "POST", body: JSON.stringify({ token }) });
		} catch {
			// Fall through to the session check; an existing cookie may still work.
		}
	}
	try {
		const session = await api("/api/session");
		applySession(session);
	} catch (error) {
		showAuth(
			error.status === 401
				? "This page needs the sign-in link printed by npm run ui. Restart the server if the link expired."
				: error.message,
		);
	}
}

function applySession(session) {
	$("session-badge").textContent = "Local session";
	$("session-badge").className = "badge ok";
	$("root-line").textContent = `Downloads: ${session.rootDisplay ?? session.root}`;
	show($("auth-card"), false);
	show($("search-card"));
	$("conflict").value = session.conflict === "skip" ? "skip" : "rename";
	$("limit").value = String(session.defaultLimit ?? 10);
}

function showAuth(message) {
	$("session-badge").textContent = "Not signed in";
	$("session-badge").className = "badge error";
	$("auth-message").textContent = message ?? "";
	show($("auth-card"));
	show($("search-card"), false);
}

$("search-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	const button = $("search-button");
	const status = $("search-status");
	button.disabled = true;
	status.textContent = "Searching…";
	try {
		const body = { query: $("query").value.trim() };
		const limit = Number($("limit").value);
		if (Number.isInteger(limit) && limit > 0) body.limit = limit;
		const yearFrom = Number($("year-from").value);
		const yearTo = Number($("year-to").value);
		if ($("year-from").value !== "" && Number.isInteger(yearFrom)) body.yearFrom = yearFrom;
		if ($("year-to").value !== "" && Number.isInteger(yearTo)) body.yearTo = yearTo;
		if ($("open-access").checked) body.openAccessOnly = true;
		const sort = $("sort").value;
		if (sort) body.sort = sort;

		const result = await api("/api/search", { method: "POST", body: JSON.stringify(body) });
		if (state.source) {
			state.source.close();
			state.source = undefined;
		}
		state.search = result;
		state.selected.clear();
		state.plan = undefined;
		state.executionId = undefined;
		show($("plan-section"), false);
		show($("progress-section"), false);
		renderResults(result);
		status.textContent = `${result.papers.length} result${result.papers.length === 1 ? "" : "s"}`;
	} catch (error) {
		status.textContent = "";
		renderSearchError(error.message);
	} finally {
		button.disabled = false;
	}
});

function renderSearchError(message) {
	const container = $("search-errors");
	clear(container);
	const box = el("div", "errors", message);
	container.append(box);
}

function renderResults(result) {
	const container = $("results");
	clear(container);
	const errors = $("search-errors");
	clear(errors);

	if (Array.isArray(result.errors) && result.errors.length > 0) {
		const box = el("div", "errors");
		box.append(el("strong", undefined, "Some sources did not answer"));
		const list = el("ul");
		for (const error of result.errors) {
			list.append(
				el("li", undefined, `${error.provider} (${error.kind}): ${error.message}`),
			);
		}
		box.append(list);
		errors.append(box);
	}

	$("result-meta").textContent =
		result.total === undefined
			? `${result.papers.length} shown`
			: `${result.papers.length} shown of ${result.total} reported`;

	for (const paper of result.papers) {
		container.append(renderPaper(paper));
	}

	show($("results-section"));
	show($("download-bar"));
	updateSelection();
}

function renderPaper(paper) {
	const card = el("article", "paper");
	card.append(el("h3", undefined, paper.title));

	const metaParts = [formatAuthors(paper.authors)];
	if (paper.year !== undefined) metaParts.push(String(paper.year));
	if (paper.venue) metaParts.push(paper.venue);
	if (paper.citationCount !== undefined) metaParts.push(`${paper.citationCount} citations`);
	card.append(el("div", "meta", metaParts.join(" · ")));

	const tags = el("div", "tags");
	if (paper.isOpenAccess === true) tags.append(el("span", "tag oa", "open access"));
	if (paper.isOpenAccess === false) tags.append(el("span", "tag", "not open access"));
	for (const field of paper.fieldsOfStudy ?? []) tags.append(el("span", "tag", field));
	if (paper.identifiers?.doi) tags.append(el("span", "tag", `DOI ${paper.identifiers.doi}`));
	if (paper.identifiers?.arxivId) tags.append(el("span", "tag", `arXiv ${paper.identifiers.arxivId}`));
	if (tags.childNodes.length > 0) card.append(tags);

	if (paper.abstract) {
		const details = el("details");
		details.append(el("summary", undefined, "Abstract"));
		details.append(el("p", "abstract", paper.abstract));
		card.append(details);
	}

	const candidates = el("div", "candidates");
	const items = paper.candidates ?? [];
	if (items.length === 0) {
		candidates.append(el("p", "muted", "No PDF candidates were reported for this paper."));
	}
	for (const candidate of items) {
		candidates.append(renderCandidate(candidate, paper));
	}
	card.append(candidates);
	return card;
}

function renderCandidate(candidate, paper) {
	const label = el("label", "candidate");
	const checkbox = el("input");
	checkbox.type = "checkbox";
	checkbox.dataset.candidateId = candidate.candidateId;
	checkbox.addEventListener("change", () => {
		if (checkbox.checked) state.selected.add(candidate.candidateId);
		else state.selected.delete(candidate.candidateId);
		updateSelection();
	});

	const body = el("span", "candidate-body");
	const title = `${candidate.source}${
		candidate.version ? ` · ${candidate.version}` : ""
	}${candidate.license ? ` · ${candidate.license}` : ""}`;
	body.append(el("span", "candidate-title", title));
	body.append(el("span", "candidate-url", candidate.displayUrl));
	body.append(
		el(
			"span",
			"muted",
			`${paper.title.length > 60 ? `${paper.title.slice(0, 57)}...` : paper.title}`,
		),
	);
	label.append(checkbox, body);
	return label;
}

function updateSelection() {
	const count = state.selected.size;
	$("selected-count").textContent = `${count} selected`;
	$("plan-button").disabled = count === 0;
}

$("plan-button").addEventListener("click", async () => {
	if (state.search === undefined || state.selected.size === 0) return;
	const button = $("plan-button");
	button.disabled = true;
	try {
		const plan = await api("/api/plans", {
			method: "POST",
			body: JSON.stringify({
				searchId: state.search.searchId,
				candidateIds: [...state.selected],
				subdir: $("subdir").value.trim(),
				conflict: $("conflict").value,
				force: $("force").checked,
			}),
		});
		state.plan = plan;
		renderPlan(plan);
	} catch (error) {
		renderSearchError(error.message);
	} finally {
		button.disabled = state.selected.size === 0;
	}
});

function renderPlan(plan) {
	$("plan-root").textContent = plan.rootDisplay ?? plan.root;
	$("plan-summary").textContent = `${plan.summary.download} to download, ${plan.summary.skipped} skipped${
		plan.summary.blocked > 0 ? `, ${plan.summary.blocked} blocked` : ""
	}`;
	const list = $("plan-items");
	clear(list);
	for (const item of plan.items) {
		list.append(renderPlanItem(item));
	}
	const confirm = $("confirm-button");
	confirm.disabled = plan.summary.download === 0;
	confirm.textContent = `Download ${plan.summary.download} file${plan.summary.download === 1 ? "" : "s"}`;
	show($("plan-section"));
}

function actionLabel(action) {
	switch (action) {
		case "download":
			return "Download";
		case "skip_duplicate":
			return "Already downloaded";
		case "skip_conflict":
			return "Skipped";
		case "blocked":
			return "Blocked";
		default:
			return action;
	}
}

function actionClass(action) {
	if (action === "download") return "download";
	if (action === "blocked") return "blocked";
	return "skip";
}

function renderPlanItem(item) {
	const row = el("div", "plan-item");
	const main = el("div", "item-main");
	main.append(el("span", "item-title", item.title));
	main.append(el("span", "item-path", item.relativePath));
	if (item.note) main.append(el("span", "muted", item.note));
	if (item.error) main.append(el("span", "warnings", item.error.message));
	row.append(main);
	row.append(el("span", `action ${actionClass(item.action)}`, actionLabel(item.action)));
	return row;
}

$("dismiss-plan").addEventListener("click", () => {
	show($("plan-section"), false);
});

$("confirm-button").addEventListener("click", async () => {
	if (state.plan === undefined) return;
	const button = $("confirm-button");
	button.disabled = true;
	try {
		const result = await api(`/api/plans/${encodeURIComponent(state.plan.planId)}/execute`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		state.executionId = result.executionId;
		startProgress(state.plan);
		subscribe(result.executionId);
		show($("plan-section"), false);
	} catch (error) {
		button.disabled = false;
		renderSearchError(error.message);
	}
});

function startProgress(plan) {
	const list = $("progress-items");
	clear(list);
	for (const item of plan.items) {
		const row = el("div", "progress-item");
		row.dataset.candidateId = item.candidateId;
		const main = el("div", "item-main");
		main.append(el("span", "item-title", item.title));
		main.append(el("span", "item-path", item.relativePath));
		row.append(main);
		row.append(el("span", "action skip", "Waiting"));
		list.append(row);
	}
	$("progress-summary").textContent = "";
	$("cancel-button").disabled = false;
	show($("progress-section"));
}

function progressRow(candidateId) {
	return document.querySelector(`.progress-item[data-candidate-id="${CSS.escape(candidateId)}"]`);
}

function setRowStatus(row, label, className) {
	const old = row.querySelector(".action");
	const badge = el("span", `action ${className}`, label);
	if (old) old.replaceWith(badge);
	else row.append(badge);
}

function subscribe(executionId) {
	if (state.source) state.source.close();
	const source = new EventSource(`/api/executions/${encodeURIComponent(executionId)}/events`);
	state.source = source;

	source.addEventListener("item_start", (event) => {
		const data = JSON.parse(event.data);
		const row = progressRow(data.candidateId);
		if (row) setRowStatus(row, "Starting", "skip");
	});

	source.addEventListener("item_progress", (event) => {
		const data = JSON.parse(event.data);
		const row = progressRow(data.candidateId);
		if (!row) return;
		let holder = row.querySelector(".item-progress");
		if (!holder) {
			holder = el("div", "item-progress");
			holder.append(el("progress"));
			holder.append(el("span"));
			row.append(holder);
		}
		const bar = holder.querySelector("progress");
		const label = holder.querySelector("span");
		if (data.total !== undefined && data.total > 0) {
			bar.max = data.total;
			bar.value = data.bytes;
			label.textContent = `${formatBytes(data.bytes)} of ${formatBytes(data.total)}`;
		} else {
			bar.removeAttribute("value");
			label.textContent = formatBytes(data.bytes);
		}
	});

	source.addEventListener("item_done", (event) => {
		const data = JSON.parse(event.data);
		const result = data.result;
		const row = progressRow(result.candidateId);
		if (!row) return;
		const holder = row.querySelector(".item-progress");
		if (holder) holder.remove();
		const previousActions = row.querySelector(".item-actions");
		if (previousActions) previousActions.remove();
		const pathNode = row.querySelector(".item-path");
		if (pathNode && result.relativePath) pathNode.textContent = result.relativePath;

		switch (result.status) {
			case "downloaded":
				setRowStatus(row, "Downloaded", "downloaded");
				break;
			case "skipped_duplicate":
				setRowStatus(row, "Already downloaded", "skip");
				break;
			case "skipped_conflict":
				setRowStatus(row, "Skipped", "skip");
				break;
			case "failed":
				setRowStatus(row, "Failed", "failed");
				break;
			case "canceled":
				setRowStatus(row, "Canceled", "canceled");
				break;
		}

		const actions = el("div", "item-actions");
		if (result.error) {
			actions.append(el("span", "warnings", result.error.message));
		}
		for (const warning of result.warnings ?? []) {
			actions.append(el("span", "warnings", warning));
		}
		if (result.fileId) {
			const link = el("a", undefined, "Preview");
			link.href = `/api/files/${encodeURIComponent(result.fileId)}`;
			link.target = "_blank";
			link.rel = "noopener";
			actions.append(link);
			const copy = el("button", "secondary", "Copy path");
			copy.type = "button";
			copy.addEventListener("click", async () => {
				try {
					await navigator.clipboard.writeText(result.relativePath ?? "");
					copy.textContent = "Copied";
					setTimeout(() => {
						copy.textContent = "Copy path";
					}, 1500);
				} catch {
					copy.textContent = "Copy failed";
				}
			});
			actions.append(copy);
		}
		if (actions.childNodes.length > 0) row.append(actions);
	});

	source.addEventListener("error", (event) => {
		if (event.data) {
			try {
				const data = JSON.parse(event.data);
				$("progress-summary").textContent = data.message;
			} catch {
				$("progress-summary").textContent = "The download run reported an error.";
			}
		}
	});

	source.addEventListener("summary", (event) => {
		const data = JSON.parse(event.data);
		const summary = data.summary;
		$("progress-summary").textContent =
			`${summary.downloaded} downloaded · ${summary.skippedDuplicate} duplicate · ` +
			`${summary.skippedConflict} skipped · ${summary.failed} failed · ${summary.canceled} canceled`;
		$("cancel-button").disabled = true;
		source.close();
		state.source = undefined;
	});

	source.onerror = () => {
		if (source.readyState === EventSource.CLOSED) {
			$("progress-summary").textContent = "The progress connection closed.";
		}
	};
}

$("cancel-button").addEventListener("click", async () => {
	if (state.executionId === undefined) return;
	$("cancel-button").disabled = true;
	try {
		await api(`/api/executions/${encodeURIComponent(state.executionId)}/cancel`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		$("progress-summary").textContent = "Canceling…";
	} catch (error) {
		$("progress-summary").textContent = error.message;
		$("cancel-button").disabled = false;
	}
});

boot();
