import {getUsableFlagURL, markFlagFailed} from "../../util/flags/CountryFlags";

/**
 * Where to draw a player's flag, in screen pixels.
 */
export interface FlagPlacement {
	/** Player id, one flag per player */
	id: number;
	slug: string;
	/** Center of the flag */
	x: number;
	y: number;
	height: number;
}

/** Flags smaller than this are not drawn, they would only be a smudge. */
const MIN_HEIGHT = 7;
/** Position and size changes below this many pixels are ignored, so a still map costs no style updates. */
const EPSILON = 0.1;

interface Entry {
	image: HTMLImageElement;
	slug: string;
	/** Aspect ratio, known once the image has loaded */
	aspect: number;
	x: number;
	y: number;
	width: number;
	height: number;
	shown: boolean;
}

/**
 * Draws country flags over the map as page elements (the images may come from another site, which a WebGL texture could not use).
 *
 * One element is kept per player and reused between frames: it is only touched when its size or position actually changed,
 * fades in once its image has loaded, and fades out when it leaves the screen or becomes too small.
 * Styling lives in base.css (.country-flag-layer, .country-flag).
 */
export class FlagOverlay {
	private layer: HTMLDivElement | undefined;
	private readonly entries = new Map<number, Entry>();

	/**
	 * Show the given flags and hide all others. Call once per frame.
	 */
	update(placements: readonly FlagPlacement[]): void {
		const visible = new Set<number>();
		for (const placement of placements) {
			if (placement.height < MIN_HEIGHT) continue;
			const entry = this.entryFor(placement);
			if (!entry || entry.aspect === 0) continue; // unusable or still loading

			const width = placement.height * entry.aspect;
			const x = placement.x - width / 2;
			const y = placement.y - placement.height / 2;
			if (x > window.innerWidth || y > window.innerHeight || x + width < 0 || y + placement.height < 0) continue;

			if (Math.abs(width - entry.width) > EPSILON || Math.abs(placement.height - entry.height) > EPSILON) {
				entry.width = width;
				entry.height = placement.height;
				entry.image.style.width = `${width}px`;
				entry.image.style.height = `${placement.height}px`;
			}
			if (Math.abs(x - entry.x) > EPSILON || Math.abs(y - entry.y) > EPSILON) {
				entry.x = x;
				entry.y = y;
				entry.image.style.transform = `translate3d(${x}px, ${y}px, 0)`;
			}
			this.setShown(entry, true);
			visible.add(placement.id);
		}

		for (const [id, entry] of this.entries) {
			if (!visible.has(id)) this.setShown(entry, false);
		}
	}

	/**
	 * Remove all flags, e.g. when the game ends.
	 */
	clear(): void {
		this.layer?.remove();
		this.layer = undefined;
		this.entries.clear();
	}

	private setShown(entry: Entry, shown: boolean): void {
		if (entry.shown === shown) return;
		entry.shown = shown;
		entry.image.classList.toggle("is-visible", shown);
	}

	private entryFor(placement: FlagPlacement): Entry | undefined {
		let entry = this.entries.get(placement.id);
		if (entry?.slug !== placement.slug) {
			entry?.image.remove();
			this.entries.delete(placement.id);
			entry = this.createEntry(placement);
		}
		return entry;
	}

	private createEntry(placement: FlagPlacement): Entry | undefined {
		const url = getUsableFlagURL(placement.slug);
		if (!url) return undefined;

		const image = document.createElement("img");
		image.className = "country-flag";
		image.alt = "";
		image.draggable = false;
		image.decoding = "async";
		const entry: Entry = {image, slug: placement.slug, aspect: 0, x: Infinity, y: Infinity, width: Infinity, height: Infinity, shown: false};
		image.addEventListener("load", () => {
			entry.aspect = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 32 / 18;
		});
		image.addEventListener("error", () => {
			// forget the entry and don't ask for this flag again for a while
			markFlagFailed(placement.slug);
			image.remove();
			if (this.entries.get(placement.id) === entry) this.entries.delete(placement.id);
		});
		image.src = url;

		this.entries.set(placement.id, entry);
		this.getLayer().appendChild(image);
		return entry;
	}

	private getLayer(): HTMLDivElement {
		if (!this.layer) {
			this.layer = document.createElement("div");
			this.layer.className = "country-flag-layer";
			this.layer.setAttribute("aria-hidden", "true");
			document.body.appendChild(this.layer);
		}
		return this.layer;
	}
}
