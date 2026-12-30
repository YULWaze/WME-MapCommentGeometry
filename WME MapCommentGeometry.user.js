// ==UserScript==
// @name 			WME MapCommentGeometry
// @author			YUL_
// @description 	This script allows creating various map features around selected road segments. Additionally, it allows creating map comments shaped as cameras and arrows.
// @match			https://www.waze.com/editor*
// @match			https://www.waze.com/*/editor*
// @match			https://beta.waze.com/editor*
// @match			https://beta.waze.com/*/editor*
// @exclude			https://www.waze.com/user/editor*
// @exclude			https://www.waze.com/*/user/editor*
// @exclude			https://beta.waze.com/user/editor*
// @exclude			https://beta.waze.com/*/user/editor*
// @grant			GM_xmlhttpRequest
// @grant			unsafeWindow
// @connect			raw.githubusercontent.com
// @require			https://greasyfork.org/scripts/24851-wazewrap/code/WazeWrap.js
// @require			https://update.greasyfork.org/scripts/509664/WME%20Utils%20-%20Bootstrap.js
// @require			https://cdn.jsdelivr.net/gh/TheEditorX/wme-sdk-plus@latest/wme-sdk-plus.js
// @require			https://cdn.jsdelivr.net/npm/@turf/turf@7/turf.min.js
// @downloadURL		https://raw.githubusercontent.com/YULWaze/WME-MapCommentGeometry/main/WME%20MapCommentGeometry.user.js
// @updateURL		https://raw.githubusercontent.com/YULWaze/WME-MapCommentGeometry/main/WME%20MapCommentGeometry.user.js
// @supportURL		https://github.com/YULWaze/WME-MapCommentGeometry/issues/new/choose
// @version 		2026.12.21
// ==/UserScript==

/* global bootstrap */
/* global GM_info */
/* global initWmeSdkPlus */
/* global turf */
/* global $ */
/* global WazeWrap */

// Hacked together by YUL_ based on WME Street to River and WME Wazer Creater
// Thanks to MapOMatic for fixing WME Wazer Creater
// Thanks to DeviateFromThePlan for cleaning up the code
// Thanks to LihtsaltMats for suggesting cleaner placement for the buttons and implementing that
// Thanks to r0den for allowing the note to be created directly on the segment and cleaning up the code.  Also, r0den is a machine!

// Instructions
// 1) Install this script in Tampermonkey.
// 2) Select a road in WME (you can create a new one in the shape of the Map Note you want to make).
// 3) Choose the width of the Map Comment from the dropdown or keep the default.
// 4) Click the "Create New" button at the bottom of the left pane or click the "Use Existing" button and then click on an existing Map Note to change its geometry to surround the selected road segment.
// 5) If you want to convert a point note to a camera or arrow-shaped area, create a new Map Note or select an existing one, and then click the corresponding button.
// If required, use WME PIE to rotate the resulting shape.

/*
To do:

- Clean up and simplify the code

- This will sometimes create map comments with invalid geometry based on how the original road is shaped.
It could be interesting to simplify the map comment geometry accordingly.
See simplify.js by Volodymyr Agafonkin (https://github.com/mourner/simplify-js)

- Allow this script to place a map comment on multiple selected segments

- Feedback:
*/

(async function () {
  const UPDATE_NOTES = "Added ability to create map notes and places around junction nodes";
  const SCRIPT_NAME = GM_info.script.name;
  const SCRIPT_VERSION = GM_info.script.version;
  const idTitle = 0;
  const idNewMapComment = 1;
  const idExistingMapComment = 2;
  const COMMENT_WIDTH_OPTIONS = new Set([10, 20, 30, 40, 50, 100]);
  const DEG_TO_RAD = Math.PI / 180;
  const SNACKBAR_AUTO_REMOVE_MS = 5000;
  const BUFFER_STEPS = 4;
  const SIMPLIFY_OPTIONS = { tolerance: 0.000003, highQuality: true };

  let wmeSdk;
  let sdkPlusInitPromise = null;
  try {
    wmeSdk = await bootstrap({
      scriptId: "wme-map-comment-geometry",
      scriptName: "WME Map Comment Geometry",
      mode: "async",
      scriptUpdateMonitor: {
        downloadUrl: GM_info.script.downloadURL,
        metaUrl: GM_info.script.updateURL,
      },
    });
  } catch (error) {
    console.error(`${SCRIPT_NAME}: Initialization failed.`, error);
    return;
  }
  void ensureSchoolZoneWriteSupport();
  WazeWrap.Interface.ShowScriptUpdate(SCRIPT_NAME, SCRIPT_VERSION, UPDATE_NOTES, "");

  const CameraLeftPoints = [
    [11, 6],
    [-4, 6],
    [-4, 3],
    [-11, 6],
    [-11, -6],
    [-4, -3],
    [-4, -6],
    [11, -6],
  ];
  const CameraRightPoints = [
    [-11, 6],
    [4, 6],
    [4, 3],
    [11, 6],
    [11, -6],
    [4, -3],
    [4, -6],
    [-11, -6],
  ];
  const CameraUpPoints = [
    [6, -11],
    [6, 4],
    [3, 4],
    [6, 11],
    [-6, 11],
    [-3, 4],
    [-6, 4],
    [-6, -11],
  ];
  const CameraDownPoints = [
    [6, 11],
    [6, -4],
    [3, -4],
    [6, -11],
    [-6, -11],
    [-3, -4],
    [-6, -4],
    [-6, 11],
  ];

  const ArrowRightPoints = [
    [0, -36],
    [0, -12],
    [5, -7],
    [12, -6],
    [24, -6],
    [24, -18],
    [36, 0],
    [24, 18],
    [24, 6],
    [12, 6],
    [2, 4],
    [-4, 2],
    [-8, -2],
    [-12, -9],
    [-12, -36],
  ];
  const ArrowLeftPoints = [
    [0, -36],
    [0, -12],
    [-5, -7],
    [-12, -6],
    [-24, -6],
    [-24, -18],
    [-36, 0],
    [-24, 18],
    [-24, 6],
    [-12, 6],
    [-2, 4],
    [4, 2],
    [8, -2],
    [12, -9],
    [12, -36],
  ];
  const ArrowStraightPoints = [
    [6, -18],
    [6, 6],
    [18, 6],
    [0, 18],
    [-18, 6],
    [-6, 6],
    [-6, -18],
  ];

  // Default widths of the Map Comment around the existing road depending on road type
  // sel.attributes.roadType: 1 = Street, 2 = PS, 3 = Freeway, 4 = Ramp, 6 = MH, 7 = mH, 8 = Offroad, 17 = Private, 20 = Parking lot
  //	const CommentWidths = [15,20,40,15,15,30,30];
  const DefaultCommentWidth = 10;

  const LAYER_CHECKBOX_WAIT_MS = 1000;
  const FEATURE_LAYERS = {
    mapComment: { layerName: "mapComments" },
    venue: { layerName: "venues" },
    "permanentHazard.schoolZone": {
      layerName: "permanentHazards",
      subCheckboxId: "layer-switcher-item_permanent_hazard_school_zone",
    },
  };

  function enableLayerCheckbox(checkboxId) {
    const checkbox = document.getElementById(checkboxId);
    if (!checkbox || checkbox.checked) {
      return;
    }

    if (!checkbox.disabled) {
      checkbox.click();
      return;
    }

    // WME clears checkbox.disabled asynchronously after the parent group turns on.
    const deadline = Date.now() + LAYER_CHECKBOX_WAIT_MS;
    function tryEnable() {
      if (checkbox.checked || !checkbox.isConnected) {
        return;
      }
      if (!checkbox.disabled) {
        checkbox.click();
        return;
      }
      if (Date.now() < deadline) {
        requestAnimationFrame(tryEnable);
      }
    }
    requestAnimationFrame(tryEnable);
  }

  async function ensureFeatureLayerVisible(featureType) {
    const layerConfig = FEATURE_LAYERS[featureType];
    if (!layerConfig) {
      return;
    }

    try {
      const isVisible = await wmeSdk.LayerSwitcher.getWMELayerVisibility({
        layerName: layerConfig.layerName,
      });
      if (!isVisible) {
        await wmeSdk.LayerSwitcher.setWMELayerVisibility({
          layerName: layerConfig.layerName,
          isVisible: true,
        });
      }
    } catch (error) {
      console.warn(`Unable to enable WME layer "${layerConfig.layerName}":`, error);
      return;
    }

    if (layerConfig.subCheckboxId) {
      enableLayerCheckbox(layerConfig.subCheckboxId);
    }
  }

	async function hasSelectedFeatures(featureType) {
		const selection = await wmeSdk.Editing.getSelection();
		if (!selection) {
			return false;
		}
		return selection.objectType === featureType;
	}

	async function addControlsToMapCommentEditPanel() {
		if (!(await hasSelectedFeatures('mapComment'))) {
			return;
		}

		if (document.getElementById("MapCommentGeoShapes") !== null) {
			console.warn("Existing map comment shape controls found. Exiting early to avoid duplicate controls.");
			return;
		}

		const lockRegion = $(".lock-edit-view");
    if (!lockRegion.length) {
      console.warn("Unable to find the lock level edit region to relatively append the map comment's controls");
      return;
    }

		const createJoystick = (areas, buttons) => {
			const unassignedAreas = new Set(areas.flat());
			const maxControlsInRow = areas.reduce((currentMax, row) => Math.max(currentMax, row.length), 0);
			const cssAreas = areas
				.map((row) => {
					if (row.length === maxControlsInRow) return `"${row.join(" ")}" 1fr`;

					const singleAreaUnits = Math.floor(maxControlsInRow / row.length);
					const availableUnits = maxControlsInRow - singleAreaUnits * row.length;

					return row.reduce((result, currentArea, currentAreaIndex, areas) => {
						const isLastArea = currentAreaIndex + 1 >= areas.length;
						const insert = (times) => {
							for (let i = 0; i < times; i++) result.push(currentArea);
						};

						insert(singleAreaUnits);
						if (isLastArea) insert(availableUnits);

						return `"${result.join(" ")}" 1fr`;
					}, []);
				})
				.join(" ");

			const joystickContainer = $('<div style="display: grid; align-items: center;"/>');
			joystickContainer.css("grid-template", cssAreas);

			const buttonElements = {};
			buttons.forEach((button) => {
				const { name, icon, handler, isSelectable = true, flipIconVertically = false } = button;
				if (!unassignedAreas.has(name)) return;
				unassignedAreas.delete(name);

				const $icon = $(`<i class="w-icon w-icon-${icon}" />`);
				if (flipIconVertically) $icon.css("transform", "rotateX(180deg)");

				const $btn = $('<wz-button color="clear-icon" size="sm" />');
				$btn.css("grid-area", name);
				if (!isSelectable) {
					$btn.attr("disabled", true);
					$icon.css("color", "#000");
				}
				$btn.append($icon);
				if (handler && isSelectable) {
					bindButtonAction($btn, `apply shape (${name})`, handler);
				}
				joystickContainer.append($btn);
				buttonElements[name] = $btn;
			});

			Array.from(unassignedAreas.values()).forEach((area) => {
				const $dummy = $("<div />");
				$dummy.css("grid-area", area);
				joystickContainer.append($dummy);
			});

			return {
				root: joystickContainer,
				buttons: buttonElements,
			};
		};

		const DPAD_AREA = {
			Up: "up",
			Left: "left",
			Right: "right",
			Down: "down",
			Middle: "middle",
		};
		const DPAD_NAV_ICONS = {
			[DPAD_AREA.Up]: "arrow-up",
			[DPAD_AREA.Down]: "arrow-down",
			[DPAD_AREA.Left]: "arrow-left",
			[DPAD_AREA.Right]: "arrow-right",
			[DPAD_AREA.Middle]: "recenter",
		};
		const createDPadJoystick = (buttons, size = "100%") => {
			if (buttons.length < 4 || buttons.length > 5) throw new Error("There must be 4 or 5 buttons in a D-Pad");

			buttons.forEach((button) => {
				button.icon = button.icon || DPAD_NAV_ICONS[button.name];
			});

			const { root, buttons: buttonElements } = createJoystick(
				[[DPAD_AREA.Up], [DPAD_AREA.Left, DPAD_AREA.Middle, DPAD_AREA.Right], [DPAD_AREA.Down]],
				buttons
			);

			Object.entries(buttonElements).forEach(([btnName, $btn]) => {
				if (!Object.values(DPAD_AREA).includes(btnName)) return;

				$btn.css("justify-self", "center");
				$btn.css("width", "fit-content");
			});

			root.css("aspect-ratio", "1");
			root.css("max-width", size);
			root.css("background-color", "var(--surface_default)");
			root.css("border-radius", "50%");
			root.css("overflow", "hidden");
			return root;
		};

		const createDPadControl = (controlName, buttons, size = "100%") => {
			const $container = $('<div style="flex: 1" />');
			$container.append($(`<wz-label style="text-align: center">${controlName}</wz-label>`));
			$container.append(createDPadJoystick(buttons, size));
			return $container;
		};

		const joysticksContainers = $('<div id="MapCommentGeoShapes" class="form-group" style="display: flex; gap: 12px" />');
		joysticksContainers.append(
			createDPadControl("Cameras", [
				{ name: DPAD_AREA.Up, handler: createUCamera },
				{ name: DPAD_AREA.Down, handler: createDCamera },
				{ name: DPAD_AREA.Left, handler: createLCamera },
				{ name: DPAD_AREA.Right, handler: createRCamera },
				{ name: DPAD_AREA.Middle, handler: () => null, isSelectable: false, icon: "speed-camera" },
			])
		);
		joysticksContainers.append(
			createDPadControl("Arrows", [
				{ name: DPAD_AREA.Up, handler: createSArrow },
				{ name: "DUMMY", handler: () => null, isSelectable: false },
				{ name: DPAD_AREA.Left, icon: "turn-left", handler: createLArrow },
				{ name: DPAD_AREA.Right, icon: "turn-right", handler: createRArrow },
				{ name: DPAD_AREA.Middle, icon: "pencil", handler: createCustomArrow },
			])
		);

		lockRegion.before(joysticksContainers);
	}

   /**
   * Removes holes from a polygon geometry, keeping only the outer ring.
   * This is necessary for school zones and venues as requested by Waze HQ for tile build compatibility.
   * @param geometry The GeoJSON geometry (Polygon or MultiPolygon)
   * @returns The geometry with only outer rings (no holes)
   */
  function removeHolesFromGeometry(geometry) {
    if (!geometry || !geometry.type) return geometry;

    if (geometry.type === 'Polygon') {
      // For Polygon, keep only the first coordinate array (outer ring)
      return {
        type: 'Polygon',
        coordinates: [geometry.coordinates[0]]
      };
    } 

    if (geometry.type === 'MultiPolygon') {
      // For MultiPolygon, keep only the first coordinate array (outer ring) of each polygon
      return {
        type: 'MultiPolygon',
        coordinates: geometry.coordinates.map(polygon => [polygon[0]])
      };
    }

    // For other geometry types, throw an error (as we don't expect holes anyway, and we can't remove them, so it's likely a mistake)
    throw new Error('Unsupported geometry type for removing holes: ' + geometry.type);
  }

  function convertLineToArrow(line) {
    const lastPoint = line.coordinates[line.coordinates.length - 1];
    const secondLastPoint = line.coordinates[line.coordinates.length - 2];
    const direction = turf.bearing(turf.point(secondLastPoint), turf.point(lastPoint));

    const arrowSize = 10; // Arrow size in meters
    const leftWing = turf.destination(turf.point(lastPoint), arrowSize, direction + 90, { units: "meters" });
    const rightWing = turf.destination(turf.point(lastPoint), arrowSize, direction - 90, { units: "meters" });

    const surroundedLine = turf.buffer(line, arrowSize / 3, { units: "meters", steps: BUFFER_STEPS });

    const arrowHead = turf.polygon([
      [
        lastPoint,
        leftWing.geometry.coordinates,
        turf.destination(turf.point(lastPoint), arrowSize, direction, { units: "meters" }).geometry.coordinates,
        rightWing.geometry.coordinates,
        lastPoint,
      ],
    ]);

    return turf.union(turf.featureCollection([surroundedLine, arrowHead])).geometry;
  }

  async function updateSelectedFeatureGeometry(newGeometry, selection) {
    if (!selection) {
      console.warn('updateSelectedFeatureGeometry has been called without active selection');
      return false;
    }

    if (selection.ids.length > 1) {
      console.warn('updateSelectedFeatureGeometry has been called with multiple selected objects, only the first one will be updated');
    }

    // Remove holes for school zones and venues (requested by Waze HQ for tile build compatibility)
    const shouldRemoveHoles = selection.objectType === 'permanentHazard' || selection.objectType === 'venue';
    const targetGeometry = shouldRemoveHoles ? removeHolesFromGeometry(newGeometry) : newGeometry;

    switch (selection.objectType) {
      case 'mapComment':
        // Live WME returns numeric IDs for unsaved comments, while updateComment requires a string.
        await wmeSdk.DataModel.MapComments.updateComment({
          mapCommentId: String(selection.ids[0]),
          geometry: targetGeometry,
        });
        return true;
      case 'permanentHazard':
        return updatePermanentHazard(selection.ids[0], { geometry: targetGeometry });
      case 'venue':
        await wmeSdk.DataModel.Venues.updateVenue({
          venueId: String(selection.ids[0]),
          geometry: targetGeometry,
        });
        return true;
      default:
        console.error('updateSelectedFeatureGeometry has been called but the selected feature is not supported: ' + selection.objectType);
        return false;
    }
  }

  async function getSelectedFeatureGeometry(selection) {
    if (!selection) {
      return null;
    }

    if (selection.ids.length > 1) {
      console.warn('getSelectedFeatureGeometry has been called with multiple selected objects, only the first one will be returned');
    }

    switch (selection.objectType) {
      case 'mapComment': {
        const mapComment = await wmeSdk.DataModel.MapComments.getById({
          mapCommentId: String(selection.ids[0]),
        });
        return mapComment?.geometry ?? null;
      }
      case 'permanentHazard': {
        const hazard = await wmeSdk.DataModel.PermanentHazards.getById({
          hazardId: selection.ids[0],
        });
        return hazard?.geometry ?? null;
      }
      default:
        console.warn('getSelectedFeatureGeometry has been called but the selected feature is not supported: ' + selection.objectType);
        return null;
    }
  }

  async function applyShapeToSelectedFeature(shapePoints) {
    const selection = await wmeSdk.Editing.getSelection();
    if (!selection) {
      return;
    }
    const geometry = await getSelectedFeatureGeometry(selection);
    if (!geometry) {
      return;
    }
    const mercatorCenter = turf.toMercator(turf.centroid(geometry).geometry).coordinates;
    await updateSelectedFeatureGeometry(buildShapePolygon(shapePoints, mercatorCenter), selection);
  }

  function createLCamera() {
    return applyShapeToSelectedFeature(CameraLeftPoints);
  }
  function createUCamera() {
    return applyShapeToSelectedFeature(CameraUpPoints);
  }
  function createRCamera() {
    return applyShapeToSelectedFeature(CameraRightPoints);
  }
  function createDCamera() {
    return applyShapeToSelectedFeature(CameraDownPoints);
  }

  function createLArrow() {
    return applyShapeToSelectedFeature(ArrowLeftPoints);
  }
  function createSArrow() {
    return applyShapeToSelectedFeature(ArrowStraightPoints);
  }
  function createRArrow() {
    return applyShapeToSelectedFeature(ArrowRightPoints);
  }
  async function drawLineGeometry() {
    let drawnLine;
    try {
      drawnLine = await wmeSdk.Map.drawLine();
    } catch {
      return null; // User cancelled the drawing
    }
    const lineGeometry = drawnLine?.geometry ?? drawnLine;
    if (!lineGeometry?.coordinates || lineGeometry.coordinates.length < 2) {
      return null;
    }
    return lineGeometry;
  }
  async function createCustomArrow() {
    const selection = await wmeSdk.Editing.getSelection();
    if (!selection) {
      return;
    }
    const lineGeometry = await drawLineGeometry();
    if (!lineGeometry) {
      return;
    }
    let arrowLine = lineGeometry;
    if (lineGeometry.coordinates.length > 2) {
      const curvedLine = turf.bezierSpline(lineGeometry, { sharpness: 0.1 }).geometry;
      arrowLine = turf.simplify(curvedLine, SIMPLIFY_OPTIONS);
    }
    const arrowGeometry = turf.simplify(convertLineToArrow(arrowLine), SIMPLIFY_OPTIONS);
    await updateSelectedFeatureGeometry(arrowGeometry, selection);
  }

  function buildShapePolygon(points, [centerX, centerY]) {
    const ring = points.map(([dx, dy]) => [centerX + dx, centerY + dy]);
    ring.push([...ring[0]]);
    return turf.toWgs84({
      type: "Polygon",
      coordinates: [ring],
    });
  }

  function geoJsonToWkt(geometry) {
    if (!geometry?.type || !geometry.coordinates) {
      throw new Error("Unsupported geometry for WKT conversion");
    }

    const formatRing = (ring) => `(${ring.map(([x, y]) => `${x} ${y}`).join(", ")})`;

    if (geometry.type === "Polygon") {
      return `POLYGON(${geometry.coordinates.map(formatRing).join(", ")})`;
    }

    if (geometry.type === "MultiPolygon") {
      const polygons = geometry.coordinates
        .map((polygon) => `(${polygon.map(formatRing).join(", ")})`)
        .join(", ");
      return `MULTIPOLYGON(${polygons})`;
    }

    throw new Error(`Unsupported geometry type for WKT conversion: ${geometry.type}`);
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand("copy");
    } finally {
      document.body.removeChild(textarea);
    }
  }

  function createSnackbar(options) {
    const { label, button, closeAutomatically = true, showCloseButton = true } = options;

    const $snackbarContainer = $('<wz-snackbar></wz-snackbar>')
    if (!showCloseButton) $snackbarContainer.attr('close-button', false);
    if (!closeAutomatically) $snackbarContainer.attr('close-automatically', false);
    $snackbarContainer.attr('align', 'center');
    $snackbarContainer.css('--wz-snackbar-position', 'absolute');

    const $textWrapper = $('<span></span>');
    $textWrapper.addClass('text-wrapper');
    $textWrapper.text(label);

    $snackbarContainer.append($textWrapper);

    let $btn = null;
    if (button) {
      const { label, onClick } = button;

      const $snackbarActions = $('<wz-snackbar-actions></wz-snackbar-actions>');
      $btn = $('<wz-button></wz-button>');
      $btn.attr('color', 'text');
      $btn.text(label);
      if (onClick) $btn.click(onClick);
      $snackbarActions.append($btn);

      $snackbarContainer.append($snackbarActions);
    }
    

    $('#map-message-container').append($snackbarContainer);
    return {
      show: () => $snackbarContainer[0].showSnackbar?.(),
      hide: () => $snackbarContainer[0].hideSnackbar?.(),
      remove: () => $snackbarContainer.remove(),
      button: $btn?.[0] || null,
    }
  }

  function showTemporarySnackbar(label) {
    const snackbar = createSnackbar({ label });
    snackbar.show();
    setTimeout(() => {
      snackbar.remove();
    }, SNACKBAR_AUTO_REMOVE_MS);
  }

  function waitForEvent(element, eventName) {
    return new Promise((resolve) => {
      element.addEventListener(eventName, () => resolve(), { once: true });
    });
  }

  function waitForSelectionChange() {
    let unbind = null;
    const promise = new Promise((resolve) => {
      unbind = wmeSdk.Events.on({
        eventName: "wme-selection-changed",
        eventHandler: () => {
          unbind?.();
          unbind = null;
          resolve();
        },
      });
    });
    return {
      promise,
      cancel: () => {
        unbind?.();
        unbind = null;
      },
    };
  }

  async function runAsync(actionLabel, fn) {
    try {
      await fn();
    } catch (error) {
      console.error(`${SCRIPT_NAME}: Failed to ${actionLabel}.`, error);
    }
  }

  function bindButtonAction($button, actionLabel, fn) {
    $button.click((e) => {
      const button = e.currentTarget;
      button.blur();
      if (button.disabled) {
        return;
      }
      button.disabled = true;
      void runAsync(actionLabel, async () => {
        try {
          await fn();
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  function hasSchoolZoneWriteMethods() {
    return (
      typeof wmeSdk?.DataModel?.PermanentHazards?.addSchoolZone === "function" &&
      typeof wmeSdk?.DataModel?.PermanentHazards?.updateSchoolZone === "function"
    );
  }

  async function initSchoolZoneWriteSupport() {
    try {
      await initWmeSdkPlus(wmeSdk, { hooks: ["DataModel.PermanentHazards"] });
      return hasSchoolZoneWriteMethods();
    } catch (error) {
      console.warn(`${SCRIPT_NAME}: WME SDK+ school zone support failed to initialize.`, error);
      return false;
    } finally {
      sdkPlusInitPromise = null;
    }
  }

  async function ensureSchoolZoneWriteSupport() {
    if (hasSchoolZoneWriteMethods()) {
      return true;
    }
    if (!sdkPlusInitPromise) {
      sdkPlusInitPromise = initSchoolZoneWriteSupport();
    }
    return sdkPlusInitPromise;
  }

  async function updatePermanentHazard(permanentHazardId, args) {
    const hazard = await wmeSdk.DataModel.PermanentHazards.getById({
      hazardId: permanentHazardId,
    });
    if (!hazard) {
      console.error(`${SCRIPT_NAME}: Permanent hazard ${permanentHazardId} was not found.`);
      return false;
    }

    if (hazard.type !== 'SCHOOL_ZONE') {
      console.error('updatePermanentHazard has been called but the given permanent hazard is not supported: ' + hazard.type);
      return false;
    }

    if (!(await ensureSchoolZoneWriteSupport())) {
      console.error(`${SCRIPT_NAME}: WME SDK+ school zone update support is unavailable.`);
      return false;
    }

    await wmeSdk.DataModel.PermanentHazards.updateSchoolZone({
      schoolZoneId: permanentHazardId,
      ...args,
    });
    return true;
  }

  /**
   * Finds the name of the school venue closest to the center of the given geometry.
   * Used to automatically name newly created school zones.
   * @param geometry The GeoJSON geometry (Polygon or MultiPolygon) of the school zone being created.
   * @returns The nearest school's name, or an empty string if none is found.
   */
  async function getNearestSchoolName(geometry) {
    if (!geometry?.type || !geometry.coordinates?.length) {
      return '';
    }

    try {
      const allVenues = await wmeSdk.DataModel.Venues.getAll();
      const schools = allVenues.filter((venue) =>
        venue.categories?.some((category) => category === 'SCHOOL' || category === 'COLLEGE_UNIVERSITY')
      );

      if (schools.length === 0) {
        return '';
      }

      const [centerLon, centerLat] = turf.centroid(geometry).geometry.coordinates;
      const cosLat = Math.cos(centerLat * DEG_TO_RAD);
      let nearestSchool = null;
      let minDistanceSq = Infinity;

      for (const school of schools) {
        const [schoolLon, schoolLat] = turf.centroid(school.geometry).geometry.coordinates;
        const deltaLon = (schoolLon - centerLon) * cosLat;
        const deltaLat = schoolLat - centerLat;
        const distanceSq = deltaLon * deltaLon + deltaLat * deltaLat;
        if (distanceSq < minDistanceSq) {
          minDistanceSq = distanceSq;
          nearestSchool = school;
        }
      }

      const schoolName = nearestSchool?.name?.trim();
      if (schoolName) {
        console.log(`Found nearby school: ${schoolName}`);
        return schoolName;
      }
    } catch (error) {
      console.warn('Error finding nearby school:', error);
    }

    return '';
  }

  async function createSchoolZoneFeature(geometry) {
    if (!(await ensureSchoolZoneWriteSupport())) {
      showTemporarySnackbar("Unable to create a school zone right now");
      return null;
    }
    return {
      type: 'permanentHazard',
      id: await wmeSdk.DataModel.PermanentHazards.addSchoolZone({
        geometry,
        name: await getNearestSchoolName(geometry),
      }),
    };
  }

  function ensureMetricUnits(value, isImperial) {
    if (!value) {
      return null;
    }

    if (!isImperial) {
      return value;
    }

    const conversionFactor = 0.3048; // 1 foot = 0.3048 meters
    return Math.round(value * conversionFactor);
  }

  function buildSegmentChains(segments) {
    const connectedByNodeId = new Map();
    const linkNode = (nodeId, segment) => {
      if (nodeId === null || nodeId === undefined) {
        return;
      }
      const connected = connectedByNodeId.get(nodeId);
      if (connected) {
        connected.push(segment);
      } else {
        connectedByNodeId.set(nodeId, [segment]);
      }
    };

    for (const segment of segments) {
      linkNode(segment.fromNodeId, segment);
      linkNode(segment.toNodeId, segment);
    }

    const getDegree = (nodeId) => connectedByNodeId.get(nodeId)?.length ?? 0;

    const visited = new Set();
    const chains = [];

    const walkChain = (startSegment, startNodeId) => {
      visited.add(startSegment.id);
      const coordinates = [...startSegment.geometry.coordinates];
      let endNodeId = startSegment.toNodeId;
      if (startSegment.fromNodeId !== startNodeId) {
        coordinates.reverse();
        endNodeId = startSegment.fromNodeId;
      }

      while (getDegree(endNodeId) === 2) {
        const nextSegment = connectedByNodeId
          .get(endNodeId)
          .find((candidate) => !visited.has(candidate.id));
        if (!nextSegment) {
          break;
        }
        visited.add(nextSegment.id);
        const nextCoords = [...nextSegment.geometry.coordinates];
        if (nextSegment.fromNodeId === endNodeId) {
          endNodeId = nextSegment.toNodeId;
        } else {
          nextCoords.reverse();
          endNodeId = nextSegment.fromNodeId;
        }
        coordinates.pop();
        coordinates.push(...nextCoords);
      }

      chains.push({
        lineString: {
          type: "LineString",
          coordinates,
        },
        trimStart: getDegree(startNodeId) <= 1,
        trimEnd: getDegree(endNodeId) <= 1,
      });
    };

    for (const segment of segments) {
      if (visited.has(segment.id)) {
        continue;
      }
      if (getDegree(segment.fromNodeId) !== 2) {
        walkChain(segment, segment.fromNodeId);
      } else if (getDegree(segment.toNodeId) !== 2) {
        walkChain(segment, segment.toNodeId);
      }
    }

    for (const segment of segments) {
      if (!visited.has(segment.id)) {
        walkChain(segment, segment.fromNodeId);
      }
    }

    return chains;
  }

  function getGeometryForLineChains(chains, options) {
    const bufferedFeatures = chains.map((chain) => {
      let targetLine = chain.lineString;
      if (options.strictBoundary && (chain.trimStart || chain.trimEnd)) {
        const totalLength = turf.length(targetLine, { units: 'meters' });
        const inset = options.width / 2 + 1; // spare an extra meter
        const startTrim = chain.trimStart ? inset : 0;
        const endTrim = chain.trimEnd ? inset : 0;
        if (totalLength > startTrim + endTrim) {
          targetLine = turf.lineSliceAlong(
            targetLine,
            startTrim,
            totalLength - endTrim,
            { units: 'meters' },
          );
        }
      }

      return turf.buffer(targetLine, options.width / 2, {
        units: 'meters',
        steps: BUFFER_STEPS,
      });
    });

    let mergedFeature = bufferedFeatures[0];
    if (bufferedFeatures.length > 1) {
      mergedFeature = turf.union(turf.featureCollection(bufferedFeatures));
      if (!mergedFeature?.geometry || mergedFeature.geometry.type !== 'Polygon') {
        showTemporarySnackbar("Selected roads must be connected or close enough to form one area");
        return null;
      }
    }

    if (!mergedFeature?.geometry) {
      return null;
    }

    let geometry = mergedFeature.geometry;
    if (options.removeHoles) {
      geometry = removeHolesFromGeometry(geometry);
    }

    return turf.simplify(geometry, SIMPLIFY_OPTIONS);
  }

  function getGeometryForNode(node, width) {
    return turf.buffer(node.geometry, width / 2, {
      units: 'meters',
      steps: BUFFER_STEPS,
    })?.geometry ?? null;
  }

  async function getSegmentsByIds(segmentIds) {
    const fetched = await Promise.all(
      segmentIds.map((segmentId) => wmeSdk.DataModel.Segments.getById({ segmentId }).catch(() => null))
    );
    return fetched.filter(Boolean);
  }

  async function getSelectedNode() {
    const selection = await wmeSdk.Editing.getSelection();
    if (selection?.objectType !== "node" || selection.ids.length === 0) {
      console.error("No node selected!");
      return null;
    }

    return wmeSdk.DataModel.Nodes.getById({ nodeId: selection.ids[0] });
  }

  async function init() {
    var langText;
    let cancelPendingUseExisting = null;

    async function finishFeatureCreation(featureType, newFeature) {
      await ensureFeatureLayerVisible(featureType);
      cancelPendingUseExisting?.();
      await wmeSdk.Editing.setSelection({
        selection: {
          ids: [newFeature.id],
          objectType: newFeature.type,
        },
      });
    }

    async function addControlsToEditPanel(panelFeatureType) {
      if (!(await hasSelectedFeatures(panelFeatureType))) {
        return;
      }
      if (document.getElementById("MapCommentGeo") !== null) {
        console.warn("An existing block of the script's controls is found. Exiting early to avoid duplicate controls");
        return; // duplicate avoidance
      }

      const isNode = panelFeatureType === "node";
      const targetPanel = isNode ? $('#edit-panel .node') : $('#segment-edit-general');
      if (!targetPanel.length) {
        console.warn(`Unable to find the ${panelFeatureType} edit panel to append the controls`);
        return;
      }

      function getFeatureHumanReadableName(type) {
        const defaultSymbol = Symbol.for('DEFAULT');
        const names = {
          segment: 'road',
          node: 'node',
          mapComment: 'map note',
          permanentHazard: {
            [defaultSymbol]: 'hazard',
            camera: 'camera',
            schoolZone: 'school zone',
          },
          venue: 'place',
          [defaultSymbol]: 'feature',
        };

        const parts = type.split('.');
        let current = names;
        for (const part of parts) {
          if (!current[part]) return current[defaultSymbol] || names[defaultSymbol];
          current = current[part];
        }

        return current[defaultSymbol] || current;
      }

      function getFeatureGeometryOptions(type) {
        const defaultSymbol = Symbol.for('DEFAULT');
        const options = {
          permanentHazard: {
            [defaultSymbol]: {
              strictBoundary: true,
              removeHoles: true,
            },
          },
          venue: {
            removeHoles: true,
          },
          [defaultSymbol]: {},
        };

        const parts = type.split('.');
        let current = options;
        for (const part of parts) {
          if (!current[part]) return current[defaultSymbol] || options[defaultSymbol];
          current = current[part];
        }

        return current[defaultSymbol] || current;
      }

      const createNewFeatureButton = (featureType, addNewFeature, geometryOptions) => {
        const $createBtn = $(
          `<wz-button style="--space-button-text: 100%;" size="sm" color="text">Create ${getFeatureHumanReadableName(featureType)}</wz-button>`
        );
        bindButtonAction($createBtn, `create ${featureType}`, async () => {
          cancelPendingUseExisting?.();
          const geometry = await getGeometryForSelectedFeature(panelFeatureType, geometryOptions);
          if (!geometry) {
            return;
          }
          const newFeature = await addNewFeature(geometry);
          if (!newFeature) {
            return;
          }
          await finishFeatureCreation(featureType, newFeature);
        });

        return $createBtn;
      }


      // Add dropdown for comment width
      const selCommentWidth = $('<wz-select id="CommentWidth" style="flex: 1" />');
      selCommentWidth.append($('<wz-option value="SEG_WIDTH">Infer</wz-option>'));
      for (const widthOption of COMMENT_WIDTH_OPTIONS) {
        selCommentWidth.append($(`<wz-option value="${widthOption}">${widthOption} m</wz-option>`));
      }
      const widthToSelect = getLastCommentWidth(NaN);
      selCommentWidth.attr("value", Number.isNaN(widthToSelect) ? "SEG_WIDTH" : String(widthToSelect));
      if (selCommentWidth[0].shadowRoot?.adoptedStyleSheets) {
        const selCommentWidthStyles = new CSSStyleSheet();
        selCommentWidthStyles.replaceSync(".wz-select { min-width: initial !important }");
        selCommentWidth[0].shadowRoot.adoptedStyleSheets.push(selCommentWidthStyles);
      }

      // Add MapCommentGeo section
      const rootContainer = $('<div id="MapCommentGeo" />');
      if (isNode) {
        rootContainer.css("padding", "var(--space-m, 16px)");
      }

      // Add comment width to section
      rootContainer.append($("<wz-label>Element Width</wz-label>"));
      const mapNoteWidthControls = $('<div style="display: flex; flex-wrap: wrap; gap: 4px 12px;" />');
      mapNoteWidthControls.append(selCommentWidth);

      if (!isNode) {
        const outsidePerimeterCheckbox = $(
          '<wz-checkbox id="OutsidePerimeter" style="width: 100%; margin: 4px 0;">Outside perimeter</wz-checkbox>'
        );
        if (getLastOutsidePerimeter()) {
          outsidePerimeterCheckbox.attr("checked", true);
          outsidePerimeterCheckbox[0].checked = true;
        }
        outsidePerimeterCheckbox.on("change", (e) => {
          setLastOutsidePerimeter(Boolean(e.target.checked));
        });
        mapNoteWidthControls.append(outsidePerimeterCheckbox);
      }

      const $useBtn = $(
        `<wz-button style="--space-button-text: 100%;" size="sm" color="text">${getString(
          idExistingMapComment
        )}</wz-button>`
      );
      bindButtonAction($useBtn, "update existing feature", async () => {
        cancelPendingUseExisting?.();
        let snackbar = null;
        let pendingSelection = null;
        let cancelled = false;
        const cancelCurrent = () => {
          cancelled = true;
          pendingSelection?.cancel();
          snackbar?.button?.click();
        };
        cancelPendingUseExisting = cancelCurrent;
        try {
          // Once the user selects an object, we'll no longer have access to the currently selected features
          // And to the edit panel improvements we've added, so we need to "cache" the geometry and width
          const captured = await captureSelectedFeature(panelFeatureType);
          if (!captured || cancelled) {
            return;
          }

          snackbar = createSnackbar({
            label: `Select an existing object to update its geometry`,
            closeAutomatically: false,
            showCloseButton: false,
            button: {
              label: 'Cancel',
            }
          });
          pendingSelection = waitForSelectionChange();
          snackbar.show();

          await Promise.race([
            pendingSelection.promise,
            waitForEvent(snackbar.button, 'click').then(() => {
              throw new Error('CANCELLED');
            }),
          ]);
          snackbar.remove();
          snackbar = null;

          if (cancelled) {
            return;
          }

          const selection = await wmeSdk.Editing.getSelection();
          if (!selection) {
            return;
          }

          const selectionGeometry = captured.buildGeometry(getFeatureGeometryOptions(selection.objectType));
          if (!selectionGeometry) {
            return;
          }
          const isUpdated = await updateSelectedFeatureGeometry(selectionGeometry, selection);
          if (!isUpdated) {
            showTemporarySnackbar(`Unable to update the ${getFeatureHumanReadableName(selection.objectType)}`);
          }
        } catch (e) {
          if (!(e instanceof Error) || e.message !== 'CANCELLED') {
            throw e;
          }
        } finally {
          if (cancelPendingUseExisting === cancelCurrent) {
            cancelPendingUseExisting = null;
          }
          pendingSelection?.cancel();
          snackbar?.remove();
        }
      });

      mapNoteWidthControls.append(
        $useBtn,
        createNewFeatureButton('mapComment', async (geometry) => {
          const mapComment = await wmeSdk.DataModel.MapComments.addComment({
            subject: '',
            geometry,
          });
          return {
            type: 'mapComment',
            id: String(mapComment.id),
          };
        }, getFeatureGeometryOptions('mapComment')),
        createNewFeatureButton('venue', async (geometry) => {
          const venueId = await wmeSdk.DataModel.Venues.addVenue({
            category: 'OTHER',
            geometry,
          });
          return {
            type: 'venue',
            id: String(venueId),
          };
        }, getFeatureGeometryOptions('venue')),
      );

      if (!isNode) {
        const createSchoolZoneFromLineButton = $(
          '<wz-button style="--space-button-text: 100%;" size="sm" color="text">Create schoolzone using drawline</wz-button>'
        );
        bindButtonAction(createSchoolZoneFromLineButton, "create school zone from drawn line", async () => {
          cancelPendingUseExisting?.();
          if (!(await ensureSchoolZoneWriteSupport())) {
            showTemporarySnackbar("Unable to create a school zone right now");
            return;
          }

          // Capture the width before drawing, while the segment is still selected
          const width = (await getUserSelectedWidth()) || DefaultCommentWidth;
          const lineGeometry = await drawLineGeometry();
          if (!lineGeometry) {
            return;
          }

          const geometry = getGeometryForLineChains(
            [{ lineString: lineGeometry, trimStart: true, trimEnd: true }],
            {
              width,
              strictBoundary: false,
              removeHoles: true,
            },
          );
          if (!geometry) {
            return;
          }

          const newFeature = await createSchoolZoneFeature(geometry);
          if (!newFeature) {
            return;
          }
          await finishFeatureCreation('permanentHazard.schoolZone', newFeature);
        });

        mapNoteWidthControls.append(
          createNewFeatureButton('permanentHazard.schoolZone', createSchoolZoneFeature, getFeatureGeometryOptions('permanentHazard.schoolZone')),
          createSchoolZoneFromLineButton,
        );
      }

      const $copyPolygonBtn = $(
        '<wz-button style="--space-button-text: 100%;" size="sm" color="text">Copy Polygon</wz-button>'
      );
      bindButtonAction($copyPolygonBtn, "copy polygon WKT", async () => {
        cancelPendingUseExisting?.();
        const geometry = await getGeometryForSelectedFeature(panelFeatureType, {});
        if (!geometry) {
          return;
        }
        const wkt = geoJsonToWkt(geometry);
        const copied = await copyTextToClipboard(wkt);
        showTemporarySnackbar(
          copied ? "Polygon WKT copied to clipboard" : "Unable to copy polygon WKT to clipboard"
        );
      });

      mapNoteWidthControls.append($copyPolygonBtn);

      rootContainer.append(mapNoteWidthControls);
      targetPanel.append(rootContainer);

      console.log("WME MapCommentGeometry");
    }

    async function getWidthOfSegments(segments) {
      const [userSettings, addresses] = await Promise.all([
        wmeSdk.Settings.getUserSettings(),
        Promise.all(
          segments.map((segment) =>
            wmeSdk.DataModel.Segments.getAddress({ segmentId: segment.id }).catch(() => null)
          )
        ),
      ]);
      const isImperial = Boolean(userSettings?.isImperial);

      const widths = segments.map((segment, index) => {
        const segmentAddress = addresses[index];
        const defaultLaneWidth = (
          segmentAddress?.country?.defaultLaneWidthPerRoadType?.[segment.roadType]
          ?? 330
        ) / 100;

        const averageNumberOfLanes =
          ((segment.fromLanesInfo?.numberOfLanes || 1) + (segment.toLanesInfo?.numberOfLanes || 1)) / 2;
        const averageLaneWidth =
          ((ensureMetricUnits(segment.fromLanesInfo?.laneWidth, isImperial) || defaultLaneWidth) +
            (ensureMetricUnits(segment.toLanesInfo?.laneWidth, isImperial) || defaultLaneWidth)) /
          2;
        return averageLaneWidth * averageNumberOfLanes;
      });

      const averageWidth = widths.reduce((sum, width) => sum + width, 0) / widths.length;
      return Math.round(averageWidth);
    }

    async function getSelectedSegments() {
      const selection = await wmeSdk.Editing.getSelection();
      if (selection?.objectType !== "segment") {
        console.error("No road selected!");
        return [];
      }

      return getSegmentsByIds(selection.ids);
    }

    async function captureSelectedFeature(featureType) {
      if (featureType === "node") {
        const node = await getSelectedNode();
        if (!node?.geometry) {
          return null;
        }

        const width =
          (await getUserSelectedWidth(
            () => getSegmentsByIds(node.connectedSegmentIds ?? []),
            DefaultCommentWidth
          )) || DefaultCommentWidth;
        return {
          width,
          buildGeometry: () => getGeometryForNode(node, width),
        };
      }

      const segments = await getSelectedSegments();
      if (segments.length === 0) {
        return null;
      }

      const chains = buildSegmentChains(segments);
      const outsidePerimeter = isOutsidePerimeterEnabled();
      const width = await getUserSelectedWidth(() => segments);
      if (!width) {
        return null;
      }
      return {
        width,
        buildGeometry: (options) =>
          getGeometryForLineChains(chains, {
            ...options,
            width,
            ...(outsidePerimeter ? { strictBoundary: false, removeHoles: true } : {}),
          }),
      };
    }

    async function getGeometryForSelectedFeature(featureType, options) {
      const captured = await captureSelectedFeature(featureType);
      if (!captured) {
        return null;
      }

      console.log(`Comment width: ${captured.width}`);
      return captured.buildGeometry(options);
    }

    function isOutsidePerimeterEnabled() {
      const checkbox = document.getElementById("OutsidePerimeter");
      return Boolean(checkbox && checkbox.checked);
    }

    function setLastOutsidePerimeter(enabled) {
      if (typeof Storage !== "undefined") {
        try {
          sessionStorage.setItem("OutsidePerimeter", enabled ? "true" : "false");
        } catch (error) {
          console.warn(`${SCRIPT_NAME}: Failed to save outside perimeter setting.`, error);
        }
      }
    }

    function getLastOutsidePerimeter() {
      if (typeof Storage !== "undefined") {
        try {
          return sessionStorage.getItem("OutsidePerimeter") === "true";
        } catch (error) {
          console.warn(`${SCRIPT_NAME}: Failed to read outside perimeter setting.`, error);
        }
      }
      return false;
    }

    async function getUserSelectedWidth(resolveSegments = getSelectedSegments, fallbackWidth = null) {
      const selCommentWidth = document.getElementById("CommentWidth");
      if (!selCommentWidth) {
        return DefaultCommentWidth;
      }
      if (selCommentWidth.value === "SEG_WIDTH") {
        const segments = await resolveSegments();
        if (segments.length === 0) {
          if (fallbackWidth !== null) {
            setlastCommentWidth(NaN);
          }
          return fallbackWidth;
        }

        const width = await getWidthOfSegments(segments);
        setlastCommentWidth(NaN);
        return width;
      } else {
        const width = parseInt(selCommentWidth.value, 10);
        setlastCommentWidth(width);
        return width;
      }
    }

    // 2013-06-09: Save current comment Width
    function setlastCommentWidth(CommentWidth) {
      if (typeof Storage !== "undefined") {
        try {
          // 2013-06-09: Yes! localStorage and sessionStorage support!
          if (!Number.isFinite(CommentWidth) || CommentWidth <= 0) {
            // We want to use the default comment width, which is based on the selected segment
            // So we don't need to save it, and if we already have it in sessionStorage, we can remove it
            sessionStorage.removeItem("CommentWidth");
            return;
          }
          sessionStorage.setItem("CommentWidth", String(CommentWidth));
        } catch (error) {
          console.warn(`${SCRIPT_NAME}: Failed to save comment width.`, error);
        }
      } else {
        // Sorry! No web storage support..
        console.log("No web storage support");
      }
    }

    // 2013-06-09: Returns last saved comment width
    function getLastCommentWidth(CommentWidth) {
      if (typeof Storage !== "undefined") {
        try {
          // 2013-06-09: Yes! localStorage and sessionStorage support!
          const parsed = Number(sessionStorage.getItem("CommentWidth"));
          if (COMMENT_WIDTH_OPTIONS.has(parsed)) {
            return parsed;
          }
        } catch (error) {
          console.warn(`${SCRIPT_NAME}: Failed to read comment width.`, error);
        }
        return Number(CommentWidth); // Default comment width
      } else {
        return Number(CommentWidth); // Default comment width
      }
    }

    // 2014-06-05: Returns WME interface language
    function getLanguage() {
      var wmeLanguage;
      var urlParts;
      urlParts = location.pathname.split("/");
      wmeLanguage = urlParts[1].toLowerCase();
      if (wmeLanguage === "editor") {
        wmeLanguage = "us";
      }
      return wmeLanguage;
    }

    // 2014-06-05: Translate text to different languages
    function intLanguageStrings() {
      switch (getLanguage()) {
        default: // 2014-06-05: English
          langText = new Array("Select a road and click this button.", "Create New", "Use Existing");
      }
    }

    // 2014-06-05: Returns the translated string to current language, if the language is not recognized assumes English
    function getString(stringID) {
      return langText[stringID];
    }

    intLanguageStrings();

    const editorHandlers = {
      segment: () => addControlsToEditPanel("segment"),
      node: () => addControlsToEditPanel("node"),
      mapComment: addControlsToMapCommentEditPanel,
    };

    wmeSdk.Events.on({
      eventName: "wme-feature-editor-opened",
      eventHandler: (e) => {
        const handler = editorHandlers[e.featureType];
        if (!handler) {
          return;
        }
        void runAsync(`open ${e.featureType} editor`, () => handler(e));
      },
    });

    const initialSelection = await wmeSdk.Editing.getSelection();
    const initialHandler = editorHandlers[initialSelection?.objectType];
    if (initialHandler) {
      await initialHandler();
    }
  }

  await runAsync("initialize", init);
})();
