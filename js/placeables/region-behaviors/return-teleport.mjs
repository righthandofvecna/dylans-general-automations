import { MODULENAME, DATNAME } from "../../utils.mjs";
import { VolumeSettings } from "../../settings.mjs";

export const RETURN_TELEPORT_FLAG = "returnTeleport";

/**
 * Compute the return position (one square away from the entered region) and metadata.
 * Prefers the previous movement waypoint / origin; falls back to opposite facing direction.
 * @param {TokenDocument} token
 * @param {Scene} scene
 * @param {object} movement
 * @param {boolean} isDoor
 * @returns {{ sceneId: string, x: number, y: number, isDoor: boolean }}
 */
export function getReturnTeleportData(token, scene, movement, isDoor = false) {
  const grid = scene?.grid ?? { sizeX: 100, sizeY: 100 };
  const waypoints = movement?.passed?.waypoints ?? [];
  const last = waypoints.at(-1) ?? { x: token.x, y: token.y };
  let prev = waypoints.at(-2);
  if (!prev || (prev.x === last.x && prev.y === last.y)) {
    prev = movement?.origin ?? null;
  }

  let returnX, returnY;
  if (prev && (prev.x !== last.x || prev.y !== last.y)) {
    const dx = Math.sign(last.x - prev.x);
    const dy = Math.sign(last.y - prev.y);
    returnX = last.x - dx * grid.sizeX;
    returnY = last.y - dy * grid.sizeY;
  } else {
    // Fallback: one square opposite the token's facing direction
    const rad = (token.rotation ?? 0) * Math.PI / 180;
    const dx = Math.round(Math.sin(rad));
    const dy = Math.round(-Math.cos(rad));
    returnX = token.x + dx * grid.sizeX;
    returnY = token.y + dy * grid.sizeY;
  }

  const snapped = grid.getSnappedPoint?.(
    { x: returnX, y: returnY },
    { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER }
  );
  if (snapped) {
    returnX = snapped.x;
    returnY = snapped.y;
  }

  return {
    sceneId: scene.id,
    x: returnX,
    y: returnY,
    isDoor: Boolean(isDoor),
  };
}

/**
 * Transfer a token (and any following tokens) to a destination scene.
 * @param {object} params
 * @param {TokenDocument} params.token
 * @param {Scene} params.sourceScene
 * @param {Scene} params.destinationScene
 * @param {{ x: number, y: number }} params.position
 * @param {User} params.user
 * @param {boolean} [params.playSound=false]
 * @param {object|null} [params.returnData=null]
 * @param {boolean} [params.clearReturnFlag=false]
 */
export async function transferTokensToScene({
  token,
  sourceScene,
  destinationScene,
  position,
  user,
  playSound = false,
  returnData = null,
  clearReturnFlag = false,
}) {
  const tokensToMove = [token];
  const enableFollow = game.modules.get(DATNAME)?.active && game.settings.get(DATNAME, "enableFollow");
  if (enableFollow) {
    const getAllFollowing = game.modules.get(DATNAME)?.api?.getAllFollowing ?? function() { return []; };
    tokensToMove.push(...getAllFollowing(token));
  }

  // Stop any in-progress movement so Foundry's #continueMovement doesn't try to
  // update these tokens after they've been deleted from the source scene.
  for (const t of tokensToMove) {
    t.stopMovement?.();
  }

  const createData = tokensToMove.map(t => {
    const data = {
      ...t.toObject(),
      x: position.x,
      y: position.y,
    };
    if (returnData) {
      foundry.utils.setProperty(data, `flags.${MODULENAME}.${RETURN_TELEPORT_FLAG}`, returnData);
    } else if (clearReturnFlag && data.flags?.[MODULENAME]) {
      delete data.flags[MODULENAME][RETURN_TELEPORT_FLAG];
    }
    return data;
  });

  const createdTokens = await destinationScene.createEmbeddedDocuments("Token", createData, { teleport: true });
  // update following
  if (enableFollow && tokensToMove.length > 1) {
    const idMap = {};
    createdTokens.forEach((t, idx) => {
      idMap[tokensToMove[idx].id] = t.id;
    });
    await destinationScene.updateEmbeddedDocuments("Token", createdTokens.map(t => ({
      _id: t.id,
      [`flags.${MODULENAME}.following.who`]: idMap[t?.getFlag(MODULENAME, "following")?.who] ?? null,
    })));
  }

  await sourceScene.deleteEmbeddedDocuments("Token", tokensToMove.map(t => t.id));

  if (playSound) {
    await new Sequence({ moduleName: MODULENAME, softFail: true })
      .sound()
        .file(game.modules.get(MODULENAME).defaults?.doorSound)
        .volume(VolumeSettings.getVolume("exit"))
        .forUsers([user.id])
        .async()
      .play();
  }
  await game.socket.emit("pullToScene", destinationScene.id, user.id, {});
}

/**
 * The ReturnTeleportRegionBehaviorType class returns a token to the scene and position
 * saved by the last cross-scene Door or core Teleport region behavior.
 */
class ReturnTeleportRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {

  static _systemType = `${MODULENAME}.returnTeleport`;

  /** @override */
  static defineSchema() {
    return {};
  }

  /* ---------------------------------------- */

  /** @override */
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter,
  };

  /* ---------------------------------------- */

  static async #onTokenEnter(event) {
    const { scene } = this;
    const { data: { token }, user } = event;
    if (!scene || !token) return;
    if (!game.user.isActiveGM) return;

    const returnInfo = token.getFlag(MODULENAME, RETURN_TELEPORT_FLAG);
    if (!returnInfo?.sceneId) return;

    const destinationScene = game.scenes.get(returnInfo.sceneId);
    if (!destinationScene) return;

    await transferTokensToScene({
      token,
      sourceScene: scene,
      destinationScene,
      position: { x: returnInfo.x, y: returnInfo.y },
      user,
      playSound: Boolean(returnInfo.isDoor),
      clearReturnFlag: true,
    });
  }

}

/**
 * Wrapper around Foundry's core TeleportTokenRegionBehaviorType#_handleRegionEvent
 * to save the source scene and return position when a teleport switches scenes.
 */
async function TeleportToken_handleRegionEvent(wrapped, event) {
  const { scene } = this;
  const { data: { token, movement }, name: eventName } = event;
  if (eventName !== CONST.REGION_EVENTS.TOKEN_ENTER || !game.user.isActiveGM || !token || !scene || !this.destination) {
    return wrapped(event);
  }

  const dest = typeof this.destination === "string" ? await fromUuid(this.destination).catch(() => null) : null;
  const destScene = dest?.documentName === "Region"
    ? dest.parent
    : (dest?.documentName === "Scene" ? dest : null);

  if (!destScene || destScene.id === scene.id) {
    return wrapped(event);
  }

  const origFlag = token.getFlag(MODULENAME, RETURN_TELEPORT_FLAG);
  const returnData = getReturnTeleportData(token, scene, movement, false);
  await token.setFlag(MODULENAME, RETURN_TELEPORT_FLAG, returnData);

  try {
    return await wrapped(event);
  } finally {
    // If the token wasn't actually teleported (e.g. cancelled confirmation dialog), restore previous flag
    if (scene.tokens.has(token.id)) {
      if (origFlag === undefined) {
        await token.unsetFlag(MODULENAME, RETURN_TELEPORT_FLAG).catch(() => {});
      } else {
        await token.setFlag(MODULENAME, RETURN_TELEPORT_FLAG, origFlag).catch(() => {});
      }
    }
  }
}

export function register() {
  const ReturnTeleportRBT = ReturnTeleportRegionBehaviorType;
  CONFIG.RegionBehavior.dataModels[ReturnTeleportRBT._systemType] = ReturnTeleportRBT;
  CONFIG.RegionBehavior.typeLabels[ReturnTeleportRBT._systemType] = `TYPES.RegionBehavior.${ReturnTeleportRBT._systemType}`;
  CONFIG.RegionBehavior.typeIcons[ReturnTeleportRBT._systemType] = "fas fa-rotate-left";

  const teleportProto = foundry.data.regionBehaviors?.TeleportTokenRegionBehaviorType?.prototype;
  if (teleportProto?._handleRegionEvent) {
    libWrapper.register(
      MODULENAME,
      "foundry.data.regionBehaviors.TeleportTokenRegionBehaviorType.prototype._handleRegionEvent",
      TeleportToken_handleRegionEvent,
      "WRAPPER"
    );
  }
}
