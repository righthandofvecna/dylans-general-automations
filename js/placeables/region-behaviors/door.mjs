import { MODULENAME } from "../../utils.mjs";
import { getReturnTeleportData, transferTokensToScene } from "./return-teleport.mjs";

// const fu = foundry.utils;

/**
 * The DoorRegionBehaviorType class defines a region behavior that represents a door between scenes.
 */
class DoorRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType {

  static _systemType = `${MODULENAME}.door`;
  
  /** @override */
  static defineSchema() {
    return {
      destinationSceneId: new foundry.data.fields.DocumentIdField({ required: true }),
      destinationPosition: new foundry.data.fields.SchemaField({
        x: new foundry.data.fields.NumberField({ required: true }),
        y: new foundry.data.fields.NumberField({ required: true }),
      }, { required: true }),
    };
  }

  /* ---------------------------------------- */

  get destinationScene() {
    return game.scenes.get(this.destinationSceneId);
  }

  /* ---------------------------------------- */

  /** @override */
  static events = {
    [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter
  };

  /* ---------------------------------------- */

  static async #onTokenEnter(event) {
    const { region, scene, destinationScene } = this;
    const { data: { token, movement }, name: eventName, user } = event;
    if (!destinationScene || !scene || !token) return;
    if (!game.user.isActiveGM) return;

    const returnData = destinationScene.id !== scene.id
      ? getReturnTeleportData(token, scene, movement, true)
      : null;

    await transferTokensToScene({
      token,
      sourceScene: scene,
      destinationScene,
      position: this.destinationPosition,
      user,
      playSound: true,
      returnData,
    });
  }

}

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api; 

/**
 * The Scene Region configuration application.
 * @extends DocumentSheetV2
 * @mixes HandlebarsApplication
 */
class DoorRegionBehaviorConfig extends HandlebarsApplicationMixin(DocumentSheetV2) {
  constructor(options) {
    super(options);
    this.options.window.icon = CONFIG.RegionBehavior.typeIcons[this.document.type];
  }

  /** @override */
  static PARTS = {
    form: {
      template: `modules/${MODULENAME}/templates/region-door.hbs`,
      scrollable: [""]
    },
    footer: {
      template: "templates/generic/form-footer.hbs"
    }
  };

  /** @override */
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    actions: {
      ...super.DEFAULT_OPTIONS.actions,
      pickLocation: DoorRegionBehaviorConfig.#pickLocation,
    }
  }, { inplace: false });

  /* -------------------------------------------- */
  /*  Context Preparation                         */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const otherScenes = game.scenes.filter(s=>s.uuid !== this.document.scene?.uuid).map(s => ({ value: s.id, label: s.name, group: s.folder?.name ?? "" }));
    return Object.assign(context, {
      region: context.document,
      buttons: this._getButtons(),
      otherScenes,
    });
  }


  /* -------------------------------------------- */

  /**
   * Get footer buttons for this behavior config sheet.
   * @returns {FormFooterButton[]}
   * @protected
   */
  _getButtons() {
    return [
      {type: "submit", icon: "fa-solid fa-floppy-disk", label: "BEHAVIOR.ACTIONS.update"}
    ];
  }

  /* -------------------------------------------- */

  static async #pickLocation(event, target) {
    const currentScene = this.document.scene;
    const destSceneId = target.form["system.destinationSceneId"].value;
    const destScene = game.scenes.get(destSceneId) ?? this.document.system.destinationScene;
    if (!destScene) {
      ui.notifications.warn("Set a destination scene before picking a location.");
      return;
    }
    await destScene.view();
    try {
      const location = await game.modules.get(MODULENAME).api.scripts.UserPaintArea();
      if (location) {
        await this.document.update({
          "system.destinationSceneId": destSceneId,
          "system.destinationPosition": { x: location.x, y: location.y }
        });
      }
    } finally {
      await currentScene?.view();
    }
  }
}


export function register() {
  const DoorRBT = DoorRegionBehaviorType;
  CONFIG.RegionBehavior.dataModels[DoorRBT._systemType] = DoorRBT;
  CONFIG.RegionBehavior.typeLabels[DoorRBT._systemType] = `TYPES.RegionBehavior.${DoorRBT._systemType}`;
  CONFIG.RegionBehavior.typeIcons[DoorRBT._systemType] = "fas fa-door-closed";

  DocumentSheetConfig.registerSheet(RegionBehavior, MODULENAME, DoorRegionBehaviorConfig, {
    makeDefault: true,
    types: [DoorRBT._systemType],
    label: "Door Behavior",
  });
}