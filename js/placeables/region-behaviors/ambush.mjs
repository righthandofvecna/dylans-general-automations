import { MODULENAME } from "../../utils.mjs";

const ANIMATION_TIMEOUT_MS = 5000;

/**
 * Race a promise against a timeout so we never hang waiting for an animation
 * that stalls or was already settled.
 */
function settle(promise) {
  return Promise.race([
    Promise.resolve(promise).catch(() => {}),
    new Promise((r) => setTimeout(r, ANIMATION_TIMEOUT_MS)),
  ]);
}

/**
 * Find the grid-snapped top-left position where a token's movement first enters a region.
 * Walks waypoints and samples along each segment rather than returning the start point
 * (waypoints[0]).
 * @param {RegionDocument} region
 * @param {TokenDocument} triggeringToken
 * @param {object} movement
 * @returns {{ x: number, y: number } | null}
 */
export function findRegionEntryPoint(region, triggeringToken, movement) {
  const scene = triggeringToken?.parent ?? region?.parent;
  const grid = scene?.grid;
  const { sizeX, sizeY } = grid ?? { sizeX: 100, sizeY: 100 };
  const elevation = triggeringToken?.elevation ?? 0;
  const halfW = ((triggeringToken?.width ?? 1) * sizeX) / 2;
  const halfH = ((triggeringToken?.height ?? 1) * sizeY) / 2;

  const snapFromCenter = (center) => {
    if (!center) return null;
    if (grid?.getSnappedPoint) {
      const topLeft = { x: center.x - halfW, y: center.y - halfH };
      return grid.getSnappedPoint(topLeft, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER });
    }
    return {
      x: Math.floor(center.x / sizeX) * sizeX,
      y: Math.floor(center.y / sizeY) * sizeY,
    };
  };

  const snapTopLeft = (pt) => {
    if (!pt) return null;
    if (grid?.getSnappedPoint) {
      return grid.getSnappedPoint(pt, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER });
    }
    return {
      x: Math.floor(pt.x / sizeX) * sizeX,
      y: Math.floor(pt.y / sizeY) * sizeY,
    };
  };

  const points = [];
  const origin = movement?.origin;
  const waypoints = movement?.passed?.waypoints ?? [];
  if (origin && Number.isFinite(origin.x) && Number.isFinite(origin.y)) {
    points.push({ x: origin.x, y: origin.y });
  }
  for (const wp of waypoints) {
    if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.y)) continue;
    const last = points.at(-1);
    if (!last || last.x !== wp.x || last.y !== wp.y) {
      points.push({ x: wp.x, y: wp.y });
    }
  }

  if (region?.testPoint && points.length > 0) {
    const firstCenter = { x: points[0].x + halfW, y: points[0].y + halfH };
    if (region.testPoint(firstCenter, elevation)) {
      return snapFromCenter(firstCenter);
    }

    const stepSize = Math.max(4, Math.min(sizeX, sizeY) / 4);
    for (let i = 0; i < points.length - 1; i++) {
      const a = { x: points[i].x + halfW, y: points[i].y + halfH };
      const b = { x: points[i + 1].x + halfW, y: points[i + 1].y + halfH };
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.ceil(dist / stepSize));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const sampleCenter = {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
        };
        if (region.testPoint(sampleCenter, elevation)) {
          return snapFromCenter(sampleCenter);
        }
      }
    }
  }

  const fallback = points.at(-1) ?? (
    triggeringToken && Number.isFinite(triggeringToken.x) && Number.isFinite(triggeringToken.y)
      ? { x: triggeringToken.x, y: triggeringToken.y }
      : null
  );
  return snapTopLeft(fallback);
}

/**
 * Check whether the given token already has an attached Ambush Region.
 * @param {TokenDocument} token
 * @returns {boolean}
 */
export function hasAttachedAmbushRegion(token) {
  const scene = token?.parent;
  if (!scene || scene.documentName !== "Scene") return false;
  return scene.regions.some(r =>
    r.attachment?.token === token.id &&
    r.behaviors.some(b => b.type === `${MODULENAME}.ambush`)
  );
}

/**
 * Create a plus-shaped Ambush Region attached to the given token, with four line spokes
 * radiating out `distance` scene units from the token (constrained by sight walls).
 * @param {TokenDocument} token
 * @param {object} [options]
 * @param {number} [options.distance=15]
 * @returns {Promise<RegionDocument|null>}
 */
export async function createAmbushRegionForToken(token, { distance = 15 } = {}) {
  const scene = token?.parent;
  if (!scene || scene.documentName !== "Scene") return null;
  if (hasAttachedAmbushRegion(token)) return null;

  const { sizeX = 100, sizeY = 100, distance: gridDistance } = scene.grid ?? {};
  const unitsPerCell = gridDistance || 1;
  const reachX = (distance / unitsPerCell) * sizeX;
  const reachY = (distance / unitsPerCell) * sizeY;

  const tw = (token.width ?? 1) * sizeX;
  const th = (token.height ?? 1) * sizeY;
  const cx = token.x + tw / 2;
  const cy = token.y + th / 2;

  const shapes = [
    // Right spoke
    {
      type: "line",
      x: cx,
      y: cy,
      length: reachX + tw / 2,
      width: th,
      rotation: 0,
      hole: false,
      gridBased: false,
    },
    // Down spoke
    {
      type: "line",
      x: cx,
      y: cy,
      length: reachY + th / 2,
      width: tw,
      rotation: 90,
      hole: false,
      gridBased: false,
    },
    // Left spoke
    {
      type: "line",
      x: cx,
      y: cy,
      length: reachX + tw / 2,
      width: th,
      rotation: 180,
      hole: false,
      gridBased: false,
    },
    // Up spoke
    {
      type: "line",
      x: cx,
      y: cy,
      length: reachY + th / 2,
      width: tw,
      rotation: 270,
      hole: false,
      gridBased: false,
    },
  ];

  const regionData = {
    name: `Ambush: ${token.name}`,
    color: "#ff4444",
    restriction: {
      enabled: true,
      type: "sight",
      priority: 0,
    },
    attachment: {
      token: token.id,
    },
    ...(token.level ? { levels: [token.level] } : {}),
    visibility: CONST.REGION_VISIBILITY.LAYER,
    shapes,
    behaviors: [
      {
        name: `Ambush: ${token.name}`,
        type: `${MODULENAME}.ambush`,
        system: {
          tokenUuid: token.uuid,
        },
        disabled: false,
      },
    ],
  };

  const [region] = await scene.createEmbeddedDocuments("Region", [regionData]);
  return region ?? null;
}

/**
 * The AmbushRegionBehaviorType class pauses the game, turns the configured token toward where
 * the triggering token entered the region, plays an optional reaction, disables itself, and
 * moves the configured token adjacent to the entry point.
 */
class AmbushRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {

  static _systemType = `${MODULENAME}.ambush`;

  /** @override */
  static defineSchema() {
    return {
      tokenUuid: new foundry.data.fields.StringField({
        required: false,
        blank: true,
        initial: "",
        label: "DGA.RegionBehaviorConfig.Ambush.token.label",
      }),
    };
  }

  /* ---------------------------------------- */

  /** @override */
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter,
  };

  /* ---------------------------------------- */

  static async #onTokenEnter(event) {
    if (!game.user.isActiveGM) return;

    const triggeringToken = event?.data?.token;
    if (!triggeringToken) return;

    const ambusher = this.tokenUuid ? await fromUuid(this.tokenUuid) : null;
    if (!ambusher) return;
    if (ambusher === triggeringToken) return; // the token can't trigger its own ambush!
    if (ambusher.disposition === triggeringToken.disposition) return; // must be aligned differently

    // Pause game!
    game.togglePause(true, { broadcast: true });

    // Determine where the triggering token intersected the region
    const target = findRegionEntryPoint(this.region, triggeringToken, event?.data?.movement);
    if (!target) return;

    // Disable region behavior so it only triggers once (and won't re-trigger when snapping)
    await this.parent.update({ disabled: true });

    // Snap the triggering token cleanly to the grid entry cell if it stopped mid-step
    if (triggeringToken.x !== target.x || triggeringToken.y !== target.y) {
      triggeringToken.stopMovement?.();
      await triggeringToken.update({ x: target.x, y: target.y });
    }

    // Wait for the triggering token's movement animation to finish before reacting and moving
    await settle(triggeringToken.object?.allAnimationsPromise);

    // Turn the ambushing token toward the entry point
    const dx = ambusher.x - target.x;
    const dy = ambusher.y - target.y;
    const rotation = (() => {
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) return 90;
        return 270;
      }
      if (dy > 0) return 180;
      return 0;
    })();
    await ambusher.update({ rotation });

    // Play surprise reaction if a handler is registered (e.g., by pokemon-assets)
    await game.modules.get(MODULENAME)?.api?.scripts?.TokenReact?.(ambusher, "surprise");

    const { sizeX, sizeY } = ambusher?.parent?.grid ?? { sizeX: 100, sizeY: 100 };

    // Move just short of colliding with the target entry point
    const nx = target.x + (Math.sign(dx) * sizeX);
    const ny = target.y + (Math.sign(dy) * sizeY);
    if (nx !== ambusher.x || ny !== ambusher.y) {
      await ambusher.update({ x: nx, y: ny });
    }
  }

}

/* -------------------------------------------- */

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Configuration sheet for the Ambush Region behavior.
 * @extends DocumentSheetV2
 * @mixes HandlebarsApplication
 */
class AmbushRegionBehaviorConfig extends HandlebarsApplicationMixin(DocumentSheetV2) {
  constructor(options) {
    super(options);
    this.options.window.icon = CONFIG.RegionBehavior.typeIcons[this.document.type];
  }

  /** @override */
  static PARTS = {
    form: {
      template: `modules/${MODULENAME}/templates/region-ambush.hbs`,
      scrollable: [""],
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const currentScene = this.document.scene;
    const tokens = (currentScene?.tokens ?? []).map(t => ({
      value: t.uuid,
      label: t.name,
    }));
    return Object.assign(context, {
      region: context.document,
      buttons: this._getButtons(),
      tokens,
      hasTokens: tokens.length > 0,
    });
  }

  /**
   * Get footer buttons for this behavior config sheet.
   * @returns {FormFooterButton[]}
   * @protected
   */
  _getButtons() {
    return [
      { type: "submit", icon: "fa-solid fa-floppy-disk", label: "BEHAVIOR.ACTIONS.update" },
    ];
  }
}

/* -------------------------------------------- */

export function register() {
  const AmbushRBT = AmbushRegionBehaviorType;
  CONFIG.RegionBehavior.dataModels[AmbushRBT._systemType] = AmbushRBT;
  CONFIG.RegionBehavior.typeLabels[AmbushRBT._systemType] = `TYPES.RegionBehavior.${AmbushRBT._systemType}`;
  CONFIG.RegionBehavior.typeIcons[AmbushRBT._systemType] = "fas fa-exclamation";

  foundry.applications.apps.DocumentSheetConfig.registerSheet(RegionBehavior, MODULENAME, AmbushRegionBehaviorConfig, {
    makeDefault: true,
    types: [AmbushRBT._systemType],
    label: "Ambush Region Behavior",
  });

  const MODULE = game.modules.get(MODULENAME);
  MODULE.api ??= {};
  MODULE.api.scripts ??= {};
  MODULE.api.scripts.findRegionEntryPoint = findRegionEntryPoint;
}
