import {
  Client,
  Guild,
  ChannelType,
  PermissionFlagsBits,
  Role,
  OverwriteResolvable,
  CategoryChannel,
  PermissionResolvable,
} from "discord.js";
import { DatabaseService } from "./DatabaseService";
import { PermissionManager } from "./PermissionManager";

export class ChannelCreator {
  private client: Client;
  private db: DatabaseService;

  constructor(client: Client, database?: DatabaseService) {
    this.client = client;
    this.db = database || new DatabaseService();
  }

  /**
   * Helper function to create a channel if it doesn't exist.
   */
  private async _createChannel(
    guild: Guild,
    batchId: number,
    batchName: string,
    batchRole: Role,
    adminRoleId: string,
    channelType: "stage" | "general",
    parentId: string | null
  ): Promise<void> {
    const channelName = `batch-${batchId}-${channelType}`;
    const existingChannel = guild.channels.cache.find(
      (ch) => ch.name === channelName
    );

    if (existingChannel) {
      console.log(`Channel ${channelName} already exists, skipping.`);
      return;
    }

    let basePermissions: PermissionResolvable[] = [];

    if (channelType === "general") {
      basePermissions = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AddReactions,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ];
    } else if (channelType === "stage") {
      // Stage voice permissions
      basePermissions = [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.Connect,
        PermissionFlagsBits.Speak,
      ];
    }

    const permissionOverwrites: OverwriteResolvable[] = [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }, // @everyone
      {
        id: adminRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.Stream,
        ],
      },
      { id: batchRole.id, allow: basePermissions },
    ];

    const channel = await guild.channels.create({
      name: channelName,
      type:
        channelType === "stage"
          ? ChannelType.GuildStageVoice // NOTE: sebenarnya bukan forum, tapi stage voice.
          : ChannelType.GuildText,
      topic: `Channel ${channelType} untuk ${batchName}`,
      permissionOverwrites,
      parent: parentId,
    });

    if (channelType === "stage") {
      await this.db.updateBatchForumChannel(batchId, channel.id);
    } else {
      await this.db.updateBatchGeneralChannel(batchId, channel.id);
    }
    console.log(`Created ${channelType} channel: ${channelName}`);
  }

  /**
   * Create thread and general channels for a batch (called once when batch starts)
   */
  async createBatchChannels(
    guild: Guild,
    batchId: number,
    batchName: string
  ): Promise<void> {
    const adminRoleId = process.env.ADMIN_ROLE_ID!;
    const categoryId = process.env.DISCORD_CATEGORY_ID!;
    const batchRoleName = `batch-${batchId}-active`;

    // Find or create batch role
    let batchRole = guild.roles.cache.find(
      (role) => role.name === batchRoleName
    );
    if (!batchRole) {
      batchRole = await guild.roles.create({
        name: batchRoleName,
        color: 0x00ff00,
        reason: `Auto-created role for ${batchName}`,
      });
    }

    // Find category by ID
    let category = guild.channels.cache.get(categoryId) as
      | CategoryChannel
      | undefined;

    // Kalau ID salah / category dihapus → bikin baru
    if (!category) {
      console.log(`Category ID ${categoryId} not found, creating...`);
      category = await guild.channels.create({
        name: "BIMBEL TRADING",
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          {
            id: guild.id, // @everyone
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: adminRoleId, // admin
            allow: [PermissionFlagsBits.ViewChannel],
          },
        ],
      });
      console.log(`Created category: ${category.name}`);
    }

    // Create channels
    await this._createChannel(
      guild,
      batchId,
      batchName,
      batchRole,
      adminRoleId,
      "stage",
      category.id
    );
    await this._createChannel(
      guild,
      batchId,
      batchName,
      batchRole,
      adminRoleId,
      "general",
      category.id
    );

    await PermissionManager.giveModuleAccess(guild, batchRole.id);

    console.log(`Batch ${batchId} channels ready for ${batchName}`);
  }

  /**
   * Archive/delete channels and roles for a completed batch.
   * This should be called when a batch status is set to 'completed'.
   */
  async archiveBatch(guild: Guild, batchId: number): Promise<void> {
    console.log(`🧹 Archiving resources for completed batch ${batchId}...`);

    const batch = await this.db.getBatchById(batchId);
    if (!batch) {
      console.error(`Batch ${batchId} not found in DB for archiving.`);
      return;
    }

    // Delete channels with individual error handling
    const channelsToDelete = [
      { id: batch.forum_channel_id, name: "forum" },
      { id: batch.general_channel_id, name: "general" },
    ];

    for (const channelInfo of channelsToDelete) {
      if (!channelInfo.id) continue;

      try {
        const channel = await guild.channels
          .fetch(channelInfo.id)
          .catch(() => null);

        if (channel) {
          await channel.delete(`Batch ${batchId} completed.`);
          console.log(
            `✅ Deleted ${channelInfo.name} channel for batch ${batchId}`
          );
        } else {
          console.log(
            `ℹ️ Channel ${channelInfo.name} (${channelInfo.id}) already deleted`
          );
        }
      } catch (error) {
        console.error(
          `⚠️ Failed to delete ${channelInfo.name} channel (${channelInfo.id}):`,
          error instanceof Error ? error.message : error
        );
        // Continue with other deletions even if one fails
      }
    }

    // Delete roles with individual error handling
    const roleNames = [`batch-${batchId}-active`, `waiting-batch-${batchId}`];

    for (const roleName of roleNames) {
      try {
        const role = guild.roles.cache.find((r) => r.name === roleName);

        if (role) {
          await role.delete(`Batch ${batchId} completed.`);
          console.log(`✅ Deleted role: ${roleName}`);
        } else {
          console.log(`ℹ️ Role ${roleName} already deleted`);
        }
      } catch (error) {
        console.error(
          `⚠️ Failed to delete role ${roleName}:`,
          error instanceof Error ? error.message : error
        );
        // Continue even if role deletion fails
      }
    }

    console.log(`✅ Archive process completed for batch ${batchId}`);
  }
}
