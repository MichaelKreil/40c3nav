import { onSystemChange, resolveMode, savedChoice, saveChoice, themes, type Mode, type Scheme, type Theme } from './themes.ts';

const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 1.5v3.5M12 19v3.5M1.5 12H5M19 12h3.5M4.6 4.6 7 7M17 17l2.4 2.4M19.4 4.6 17 7M7 17l-2.4 2.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.5A9 9 0 0 1 9.5 3.5a9 9 0 1 0 11 11z" fill="currentColor"/></svg>';

/** A tiny map in the colours of the scheme. Contains no text from outside. */
function preview({ map: c }: Scheme): string {
	const { stage, social, assembly, toilet } = c.categories;
	return `<svg viewBox="0 0 84 44" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
		<rect width="84" height="44" fill="${c.ground}"/>
		<rect x="9" y="7" width="66" height="30" fill="${c.room}" stroke="${c.wall}" stroke-width="2"/>
		<rect x="10" y="8" width="22" height="28" fill="${stage.fill}"/>
		<rect x="36" y="11" width="15" height="10" fill="${social.fill}"/>
		<rect x="36" y="25" width="15" height="9" fill="${toilet.fill}"/>
		<rect x="55" y="11" width="16" height="23" fill="${assembly.fill}"/>
		<circle cx="21" cy="22" r="5" fill="${stage.icon}"/>
		<path d="M57 17h12M57 22h9" stroke="${c.text}" stroke-width="2.5"/>
	</svg>`;
}

/** The menu for the colours: one row per theme, light on the left and dark on the right. */
export function createPicker(root: HTMLElement, onPick: (theme: Theme, mode: Mode) => void): void {
	const choice = savedChoice();
	const button = root.querySelector<HTMLButtonElement>('#colours-button')!;
	const menu = root.querySelector<HTMLElement>('#colours-menu')!;

	const grid = document.createElement('div');
	grid.className = 'grid';
	grid.innerHTML = `<span></span><span class="mode">${SUN}Light</span><span class="mode">${MOON}Dark</span>`;
	const cells: { cell: HTMLButtonElement; theme: Theme; mode: Mode }[] = [];
	for (const theme of themes) {
		const name = document.createElement('span');
		name.textContent = theme.name;
		grid.append(name);
		for (const mode of ['light', 'dark'] as const) {
			const cell = document.createElement('button');
			cell.type = 'button';
			cell.innerHTML = preview(theme[mode]);
			cell.setAttribute('aria-label', `${theme.name}, ${mode}`);
			cell.onclick = () => {
				choice.theme = theme;
				choice.mode = mode;
				update(true);
			};
			cells.push({ cell, theme, mode });
			grid.append(cell);
		}
	}

	const auto = document.createElement('label');
	auto.className = 'auto';
	const checkbox = document.createElement('input');
	checkbox.type = 'checkbox';
	checkbox.onchange = () => {
		// Switching it off keeps what is on the screen.
		choice.mode = checkbox.checked ? 'auto' : resolveMode(choice);
		update(true);
	};
	auto.append(checkbox, 'Light or dark like my system');
	menu.append(grid, auto);

	function update(save: boolean): void {
		const mode = resolveMode(choice);
		for (const c of cells) c.cell.setAttribute('aria-pressed', String(c.theme === choice.theme && c.mode === mode));
		checkbox.checked = choice.mode === 'auto';
		button.innerHTML = mode === 'dark' ? MOON : SUN;
		if (save) saveChoice(choice);
		onPick(choice.theme, mode);
	}

	const toggle = (open: boolean) => {
		menu.hidden = !open;
		button.setAttribute('aria-expanded', String(open));
	};
	button.onclick = () => toggle(menu.hidden !== false);
	document.addEventListener('pointerdown', (event) => {
		if (!root.contains(event.target as Node)) toggle(false);
	});
	root.addEventListener('keydown', (event) => {
		if (event.key !== 'Escape' || menu.hidden) return;
		toggle(false);
		button.focus();
	});
	onSystemChange(() => update(false));
	update(false);
}
