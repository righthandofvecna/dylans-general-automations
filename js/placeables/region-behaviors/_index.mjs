import * as door from "./door.mjs";
import * as oneWayJump from "./one-way-jump.mjs";
import * as slidingIce from "./sliding-ice.mjs";
import * as imageShow from "./image-show.mjs";
import * as animationOverlay from "./animation-overlay.mjs";
import * as returnTeleport from "./return-teleport.mjs";
import * as ambush from "./ambush.mjs";


export function register() {
  door.register();
  oneWayJump.register();
  slidingIce.register();
  imageShow.register();
  animationOverlay.register();
  returnTeleport.register();
  ambush.register();
}
