// The /perm role rule for a server member outside a slash command, e.g. the
// Discord Activity (#308). The same rule as checkCommandRolePermission in
// src/bot/runtime-methods/permissions.js: without /perm in the plan every
// command is open; the server's owner and whoever may manage it always pass;
// otherwise the member's roles (with @everyone, the server's own ID) decide.
import { PermissionFlagsBits } from "discord.js";

import { evaluateCommandPermission } from "../command-permissions-store.js";
import { requireCapability } from "../core/entitlements.js";

const SNOWFLAKE = /^\d{17,22}$/;

/**
 * @param {{ guild: any, member: any, command: string }} input
 * @param {{ capability?: typeof requireCapability, evaluate?: typeof evaluateCommandPermission }} [deps]
 */
export function memberMayUseCommand({ guild, member, command }, { capability = requireCapability, evaluate = evaluateCommandPermission } = {}) {
  const guildId = String(guild?.id || "");
  if (!guildId || !member) return false;
  if (!capability(guildId, "role_permissions")?.ok) return true;
  if (String(guild.ownerId || "") === String(member.id || "")) return true;
  const permissions = member.permissions;
  if (permissions?.has?.(PermissionFlagsBits.Administrator) || permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  const roleIds = [...(member.roles?.cache?.keys?.() || [])].map(String).filter((id) => SNOWFLAKE.test(id));
  roleIds.push(guildId);
  return evaluate(guildId, command, roleIds)?.allowed === true;
}
