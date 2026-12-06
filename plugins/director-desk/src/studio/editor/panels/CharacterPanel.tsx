import { t } from "../../../i18n";
import { MotionPanel } from "./MotionPanel";
import { useMemo, useState } from "react";
import {
  InspectorAxisGroup,
  InspectorColorField,
  InspectorPanel,
  InspectorRangeNumberField,
  InspectorTextField,
  InspectorSection,
} from "./InspectorControls";
import { MANNEQUIN_POSE_PRESETS } from "../presets/mannequinPosePresets";
import { getCrowdAnchorTransform, useDirectorStore } from "../store/directorStore";

function replaceAxis(tuple: [number, number, number], axis: 0 | 1 | 2, value: number): [number, number, number] {
  return tuple.map((item, index) => (index === axis ? value : item)) as [number, number, number];
}

export function CharacterPanel() {
  const [activeTab, setActiveTab] = useState<"properties" | "pose" | "motion">("properties");
  const selectedCrowdId = useDirectorStore((state) => state.selectedCrowdId);
  const selectedObjectId = useDirectorStore((state) => state.selectedObjectId);
  const objects = useDirectorStore((state) => state.project.objects);
  const updateObjectName = useDirectorStore((state) => state.updateObjectName);
  const updateCrowdLabel = useDirectorStore((state) => state.updateCrowdLabel);
  const updateObjectTransform = useDirectorStore((state) => state.updateObjectTransform);
  const updateCrowdTransform = useDirectorStore((state) => state.updateCrowdTransform);
  const updateUniformScale = useDirectorStore((state) => state.updateUniformScale);
  const updateCrowdUniformScale = useDirectorStore((state) => state.updateCrowdUniformScale);
  const updateObjectColor = useDirectorStore((state) => state.updateObjectColor);
  const updateCrowdColor = useDirectorStore((state) => state.updateCrowdColor);
  const applyPosePreset = useDirectorStore((state) => state.applyPosePreset);
  const applyCrowdPosePreset = useDirectorStore((state) => state.applyCrowdPosePreset);
  const updatePoseControl = useDirectorStore((state) => state.updatePoseControl);
  const updateCrowdPoseControl = useDirectorStore((state) => state.updateCrowdPoseControl);

  const selection = useMemo(() => {
    const role = objects.find((item) => item.id === selectedObjectId && item.kind === "character");

    if (selectedCrowdId) {
      const crowdMembers = objects.filter((item) => item.kind === "character" && item.crowdId === selectedCrowdId);
      const crowdAnchor = getCrowdAnchorTransform(objects, selectedCrowdId);

      if (crowdMembers.length && crowdAnchor) {
        return {
          mode: "crowd" as const,
          crowdId: selectedCrowdId,
          crowdMembers,
          crowdAnchor,
          role: crowdMembers[crowdMembers.length - 1] ?? crowdMembers[0],
          name: crowdMembers[0]?.crowdLabel ?? t("tree.crowd"),
          color: crowdMembers[0]?.color ?? "#4F8EF7",
        };
      }
    }

    if (!role) return null;

    return {
      mode: "single" as const,
      crowdId: null,
      crowdMembers: [role],
      crowdAnchor: role.transform,
      role,
      name: role.name,
      color: role.color ?? "#4F8EF7",
    };
  }, [objects, selectedCrowdId, selectedObjectId]);

  if (!selection) return null;

  const role = selection.role;
  const roleColor = selection.color;
  const transform = selection.crowdAnchor;
  const isCrowd = selection.mode === "crowd";
  const tab = isCrowd && activeTab === "motion" ? "properties" : activeTab;
  const poseGroups = [
    {
      title: t("pose.groups.body"),
      controls: [
        { key: "body.pitch", label: t("pose.controls.leanForward") },
        { key: "body.yaw", label: t("pose.controls.turn") },
        { key: "body.roll", label: t("pose.controls.leanSide") },
      ],
    },
    {
      title: t("pose.groups.torso"),
      controls: [
        { key: "torso.pitch", label: t("pose.controls.leanForward") },
        { key: "torso.yaw", label: t("pose.controls.twist") },
        { key: "torso.roll", label: t("pose.controls.leanSide") },
      ],
    },
    {
      title: t("pose.groups.head"),
      controls: [
        { key: "head.pitch", label: t("pose.controls.nod") },
        { key: "head.yaw", label: t("pose.controls.turnHead") },
        { key: "head.roll", label: t("pose.controls.tiltHead") },
      ],
    },
    {
      title: t("pose.groups.leftShoulder"),
      controls: [
        { key: "leftShoulder.pitch", label: t("pose.controls.raiseForward") },
        { key: "leftShoulder.spread", label: t("pose.controls.spread") },
        { key: "leftShoulder.twist", label: t("pose.controls.twist") },
      ],
    },
    {
      title: t("pose.groups.rightShoulder"),
      controls: [
        { key: "rightShoulder.pitch", label: t("pose.controls.raiseForward") },
        { key: "rightShoulder.spread", label: t("pose.controls.spread") },
        { key: "rightShoulder.twist", label: t("pose.controls.twist") },
      ],
    },
    {
      title: t("pose.groups.leftElbow"),
      controls: [{ key: "leftElbow.bend", label: t("pose.controls.bend") }],
    },
    {
      title: t("pose.groups.rightElbow"),
      controls: [{ key: "rightElbow.bend", label: t("pose.controls.bend") }],
    },
    {
      title: t("pose.groups.leftHip"),
      controls: [
        { key: "leftHip.pitch", label: t("pose.controls.liftForward") },
        { key: "leftHip.spread", label: t("pose.controls.spread") },
        { key: "leftHip.twist", label: t("pose.controls.twist") },
      ],
    },
    {
      title: t("pose.groups.rightHip"),
      controls: [
        { key: "rightHip.pitch", label: t("pose.controls.liftForward") },
        { key: "rightHip.spread", label: t("pose.controls.spread") },
        { key: "rightHip.twist", label: t("pose.controls.twist") },
      ],
    },
    {
      title: t("pose.groups.leftKnee"),
      controls: [{ key: "leftKnee.bend", label: t("pose.controls.bend") }],
    },
    {
      title: t("pose.groups.rightKnee"),
      controls: [{ key: "rightKnee.bend", label: t("pose.controls.bend") }],
    },
  ] as const;

  return (
    <InspectorPanel
      title={t("character.title")}
      ariaLabel={t("character.panel")}
      className="character-inspector"
      tabs={[
        { label: t("shell.properties"), active: tab === "properties", onClick: () => setActiveTab("properties") },
        ...(!isCrowd ? [{ label: t("tabs.motion"), active: tab === "motion", onClick: () => setActiveTab("motion") }] : []),
        { label: t("tabs.pose"), active: tab === "pose", onClick: () => setActiveTab("pose") },
      ]}
    >
      {tab === "motion" ? <MotionPanel key={role.id} object={role} /> : tab === "properties" ? (
        <>
          <InspectorTextField
            label={t("fields.name")}
            ariaLabel={t("character.nameAria")}
            value={selection.name}
            onChange={(value) => {
              if (isCrowd && selection.crowdId) {
                updateCrowdLabel(selection.crowdId, value);
                return;
              }

              updateObjectName(role.id, value);
            }}
          />
          <InspectorAxisGroup
            label={t("fields.position")}
            axes={[
              {
                axis: "X",
                ariaLabel: `${t("character.positionAria")} X`,
                value: transform.position[0],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        position: replaceAxis(transform.position, 0, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        position: replaceAxis(transform.position, 0, Number(value)),
                      }),
              },
              {
                axis: "Y",
                ariaLabel: `${t("character.positionAria")} Y`,
                value: transform.position[1],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        position: replaceAxis(transform.position, 1, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        position: replaceAxis(transform.position, 1, Number(value)),
                      }),
              },
              {
                axis: "Z",
                ariaLabel: `${t("character.positionAria")} Z`,
                value: transform.position[2],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        position: replaceAxis(transform.position, 2, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        position: replaceAxis(transform.position, 2, Number(value)),
                      }),
              },
            ]}
          />
          <InspectorAxisGroup
            label={t("fields.rotation")}
            axes={[
              {
                axis: "X",
                ariaLabel: `${t("character.rotationAria")} X`,
                value: transform.rotation[0],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        rotation: replaceAxis(transform.rotation, 0, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        rotation: replaceAxis(transform.rotation, 0, Number(value)),
                      }),
              },
              {
                axis: "Y",
                ariaLabel: `${t("character.rotationAria")} Y`,
                value: transform.rotation[1],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        rotation: replaceAxis(transform.rotation, 1, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        rotation: replaceAxis(transform.rotation, 1, Number(value)),
                      }),
              },
              {
                axis: "Z",
                ariaLabel: `${t("character.rotationAria")} Z`,
                value: transform.rotation[2],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        rotation: replaceAxis(transform.rotation, 2, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        rotation: replaceAxis(transform.rotation, 2, Number(value)),
                      }),
              },
            ]}
          />
          <InspectorAxisGroup
            label={t("fields.scale")}
            axes={[
              {
                axis: "X",
                ariaLabel: `${t("character.scaleAria")} X`,
                step: "0.01",
                value: transform.scale[0],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        scale: replaceAxis(transform.scale, 0, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        scale: replaceAxis(transform.scale, 0, Number(value)),
                      }),
              },
              {
                axis: "Y",
                ariaLabel: `${t("character.scaleAria")} Y`,
                step: "0.01",
                value: transform.scale[1],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        scale: replaceAxis(transform.scale, 1, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        scale: replaceAxis(transform.scale, 1, Number(value)),
                      }),
              },
              {
                axis: "Z",
                ariaLabel: `${t("character.scaleAria")} Z`,
                step: "0.01",
                value: transform.scale[2],
                onChange: (value) =>
                  isCrowd && selection.crowdId
                    ? updateCrowdTransform(selection.crowdId, {
                        scale: replaceAxis(transform.scale, 2, Number(value)),
                      })
                    : updateObjectTransform(role.id, {
                        scale: replaceAxis(transform.scale, 2, Number(value)),
                      }),
              },
            ]}
          />
          <InspectorRangeNumberField
            label={t("fields.uniformScale")}
            rangeAriaLabel={t("common.slider", { label: t("character.uniformScaleAria") })}
            numberAriaLabel={t("character.uniformScaleAria")}
            max="3"
            min="0.2"
            step="0.01"
            value={transform.scale[0]}
            onValueChange={(value) =>
              isCrowd && selection.crowdId
                ? updateCrowdUniformScale(selection.crowdId, Number(value))
                : updateUniformScale(role.id, Number(value))
            }
          />
          <InspectorColorField
            label={t("fields.color")}
            colorAriaLabel={t("character.colorAria")}
            hexAriaLabel={`${t("character.colorAria")} HEX`}
            value={roleColor}
            onColorChange={(value) =>
              isCrowd && selection.crowdId ? updateCrowdColor(selection.crowdId, value) : updateObjectColor(role.id, value)
            }
            onHexChange={(value) =>
              isCrowd && selection.crowdId ? updateCrowdColor(selection.crowdId, value) : updateObjectColor(role.id, value)
            }
          />
        </>
      ) : (
        <InspectorSection title={t("character.posePresets")} className="pose-preset-section">
          {role.characterRig ? (
            <>
              <div className="preset-grid">
                {MANNEQUIN_POSE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    className={role.characterRig?.posePresetId === preset.id ? "is-active" : undefined}
                    type="button"
                    onClick={() =>
                      isCrowd && selection.crowdId
                        ? applyCrowdPosePreset(selection.crowdId, preset.id)
                        : applyPosePreset(role.id, preset.id)
                    }
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <InspectorSection title={t("character.poseAdjust")} className="pose-adjust-section">
                <div className="pose-groups">
                  {poseGroups.map((group) => (
                    <section key={group.title} className="pose-group">
                      <h4>{group.title}</h4>
                      {group.controls.map((control) => (
                        <InspectorRangeNumberField
                          key={control.key}
                          label={control.label}
                          rangeAriaLabel={t("common.slider", { label: `${group.title} · ${control.label}` })}
                          numberAriaLabel={`${group.title} · ${control.label}`}
                          max="90"
                          min="-90"
                          step="1"
                          value={role.characterRig?.controls[control.key] ?? 0}
                          onValueChange={(value) =>
                            isCrowd && selection.crowdId
                              ? updateCrowdPoseControl(selection.crowdId, control.key, Number(value))
                              : updatePoseControl(role.id, control.key, Number(value))
                          }
                        />
                      ))}
                    </section>
                  ))}
                </div>
              </InspectorSection>
            </>
          ) : (
            <p>{t("character.noRig")}</p>
          )}
        </InspectorSection>
      )}
    </InspectorPanel>
  );
}
