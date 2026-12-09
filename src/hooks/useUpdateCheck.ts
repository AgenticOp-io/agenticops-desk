import { useEffect, useState } from "react";

export function useUpdateCheck(settingsSection: string) {
  const [updateNote, setUpdateNote] = useState("");
  const [updateReady, setUpdateReady] = useState(false);
  const [updateVersion, setUpdateVersion] = useState("");
  const [updateInstallable, setUpdateInstallable] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  // The check also fetches and stages a code patch, so its outcome (Restart / Download and install) is always shown.
  const checkUpdates = () => {
    setUpdateNote("Checking for a newer version…");
    void window.desk
      .checkForUpdate()
      .then((info) => {
        setUpdateVersion(info.current);
        setUpdateReady(info.patch.ready);
        setUpdateInstallable(info.canInstall);
        setUpdateNote(
          info.patch.note
            ? `This copy is ${info.current}. ${info.patch.note}`
            : info.latest
              ? `This copy is ${info.current}. Latest release is ${info.latest}. ${info.url ?? ""} ${info.note}`
              : `${info.note} This copy is ${info.current}.`,
        );
      })
      .catch(() => {
        setUpdateVersion((v) => v || "unknown");
        setUpdateNote("The update check failed. Try again.");
      });
  };
  useEffect(() => {
    if (settingsSection === "updates" && !updateVersion) checkUpdates();
  }, [settingsSection, updateVersion]);
  return { updateNote, setUpdateNote, updateReady, updateVersion, updateInstallable, updateBusy, setUpdateBusy, checkUpdates };
}
