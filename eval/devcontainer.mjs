/**
 * A devcontainer.json is what really runs, so it may not ask for more than the trust envelope beside it declares:
 * no host powers, and only the capabilities, host folders and secret names that the envelope lists.
 * It is not a full reading: a Docker Compose file and what a feature adds by itself are not looked at.
 */
export const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i;

const list = (x) => [x ?? []].flat().map((item) => (typeof item === "string" ? item : JSON.stringify(item) ?? ""));
const capName = (cap) => cap.trim().toUpperCase().replace(/^CAP_/, "");

/** docker's own flags as [flag, value]: "--cap-add=X", "--cap-add" "X", "-v/a:/b". */
function flagsOf(runArgs) {
  const args = list(runArgs).map((a) => a.trim());
  return args.flatMap((arg, i) => {
    const [, flag, value] = /^(--[\w-]+)(?:=([\s\S]*))?$/.exec(arg) ?? /^(-v)([\s\S]*)$/.exec(arg) ?? [];
    return flag ? [[flag, value || (args[i + 1] ?? "")]] : [];
  });
}

/** The host folder of a mount, or null when it is a named volume. The three ways to write one: text, an object, -v. */
function hostFolder(mount) {
  const field = (names) => new RegExp(`(?:^|[,{"])(?:${names})"?\\s*[=:]\\s*"?([^,"]*)`).exec(mount)?.[1].trim();
  const source = field("source|src");
  if (source !== undefined || /(^|[,{"])type"?\s*[=:]/.test(mount)) return field("type") === "bind" || /^[/.~$\\]/.test(source ?? "") ? source ?? "" : null;
  const [from, to] = mount.replace(/\$\{[^}]*\}/g, (v) => v.replaceAll(":", "\0")).split(":").map((x) => x.replaceAll("\0", ":"));
  return to !== undefined && /^[/.~$\\]/.test(from) ? from : null;
}

/** What a devcontainer.json asks for beyond the envelope, in words. An empty list means nothing. */
export function widerThanEnvelope(dc, trust, dangerousCaps) {
  if (typeof dc !== "object" || dc === null || Array.isArray(dc)) return ["does not hold an object"];
  const found = [];
  const flags = flagsOf(dc.runArgs);
  const values = (...names) => flags.filter(([flag]) => names.includes(flag)).map(([, value]) => value);

  if ((dc.privileged ?? false) !== false || flags.some(([f, v]) => f === "--privileged" && v !== "false")) found.push("runs privileged, which gives it the host");
  for (const [flag, value] of flags) {
    if (["--pid", "--ipc", "--uts", "--userns", "--cgroupns", "--network", "--net"].includes(flag) && value === "host") found.push(`shares the host's own (${flag}=host)`);
    if (["--device", "--volumes-from", "--device-cgroup-rule"].includes(flag)) found.push(`asks for ${flag}, which no envelope can declare`);
  }
  for (const opt of [...list(dc.securityOpt), ...values("--security-opt")]) if (/unconfined|disable/i.test(opt)) found.push(`turns a protection off (${opt})`);
  for (const feature of Object.keys(dc.features ?? {})) if (/docker-(in|outside-of|from)-docker/.test(feature)) found.push(`uses ${feature}, which gives it the host's Docker or runs privileged`);

  const declared = list(trust.capAdd).map(capName);
  for (const cap of [...list(dc.capAdd), ...values("--cap-add")].flatMap((c) => c.split(/[^\w]+/)).filter(Boolean).map(capName)) {
    if (dangerousCaps.includes(cap)) found.push(`adds the capability ${cap}, never allowed in a template`);
    else if (!declared.includes(cap)) found.push(`adds the capability ${cap}, which trustEnvelope.capAdd does not name`);
  }

  const mounts = (Array.isArray(trust.readOnlyMounts) ? trust.readOnlyMounts : []).filter((m) => typeof m?.hostPath === "string");
  for (const mount of [...list(dc.mounts), ...list(dc.workspaceMount), ...values("--mount", "-v", "--volume")]) {
    const folder = hostFolder(mount);
    if (folder === null || trust.allowHostMounts === true) continue;
    const known = mounts.find((m) => folder === m.hostPath || (folder.startsWith(m.hostPath.replace(/\/*$/, "/")) && !folder.split(/[\\/]/).includes("..")));
    if (!known) found.push(`mounts the host folder ${folder}, which the envelope does not declare`);
    else if (known.readOnly === true && !/\b(readonly|ro)\b/i.test(mount)) found.push(`mounts ${folder} for writing, but the envelope says read-only`);
  }

  for (const name of Object.keys({ ...dc.containerEnv, ...dc.remoteEnv })) {
    if (SECRET_NAME.test(name) && !list(trust.secretSlots).includes(name)) found.push(`passes in ${name}, which trustEnvelope.secretSlots does not name`);
  }
  return found;
}
