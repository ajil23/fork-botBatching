import {
  Guild,
  TextChannel,
  NewsChannel,
  StageChannel,
  VoiceChannel,
  GuildBasedChannel,
  ChannelType,
  ForumChannel,
} from "discord.js";

export class PermissionManager {
  /**
   * Learning channels that should be accessible (configurable)
   */
  private static learningChannels = [
    "learning",
    // Tambah channel learning lain di sini kalau ada
  ];

  /**
   * Type guard: memastikan channel punya permissionOverwrites
   */
  private static isPermissionableChannel(
    ch: GuildBasedChannel
  ): ch is
    | TextChannel
    | NewsChannel
    | StageChannel
    | VoiceChannel
    | ForumChannel {
    return (
      ch.type === ChannelType.GuildText ||
      ch.type === ChannelType.GuildAnnouncement ||
      ch.type === ChannelType.GuildStageVoice ||
      ch.type === ChannelType.GuildVoice ||
      ch.type === ChannelType.GuildForum
    );
  }

  /**
   * Helper: cari channel by name yang bisa diatur permission
   */
  private static findPermissionableChannel(
    guild: Guild,
    name: string
  ):
    | TextChannel
    | NewsChannel
    | StageChannel
    | VoiceChannel
    | ForumChannel
    | null {
    const ch = guild.channels.cache.find((c) => c.name === name);
    if (ch && this.isPermissionableChannel(ch)) {
      return ch;
    }
    return null;
  }

  /**
   * Give role access to learning channels
   */
  static async giveAccessToLearningChannels(
    guild: Guild,
    roleId: string
  ): Promise<void> {
    const role = guild.roles.cache.get(roleId);
    if (!role) {
      console.error(`Role ${roleId} not found`);
      return;
    }

    for (const channelName of this.learningChannels) {
      const channel = this.findPermissionableChannel(guild, channelName);
      if (!channel) {
        console.log(`Channel #${channelName} not found or not permissionable`);
        continue;
      }

      try {
        await channel.permissionOverwrites.create(role, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AddReactions: true,
          AttachFiles: true,
          EmbedLinks: true,
        });

        console.log(`✅ Given ${role.name} access to #${channelName}`);
      } catch (error) {
        console.error(`Error giving access to #${channelName}:`, error);
      }
    }
  }

  /**
   * Remove role access from learning channels
   */
  static async removeAccessFromLearningChannels(
    guild: Guild,
    roleId: string
  ): Promise<void> {
    const role = guild.roles.cache.get(roleId);
    if (!role) {
      console.error(`Role ${roleId} not found`);
      return;
    }

    for (const channelName of this.learningChannels) {
      const channel = this.findPermissionableChannel(guild, channelName);
      if (!channel) continue;

      try {
        const existingOverwrite = channel.permissionOverwrites.cache.get(
          role.id
        );
        if (existingOverwrite) {
          await existingOverwrite.delete();
          console.log(`✅ Removed ${role.name} access from #${channelName}`);
        }
      } catch (error) {
        console.error(`Error removing access from #${channelName}:`, error);
      }
    }
  }

  /**
   * Setup waiting list channel permissions
   */
  static async setupWaitingListAccess(guild: Guild): Promise<void> {
    const channelId = process.env.WAITING_LIST_CHANNEL_ID;
    if (!channelId) {
      console.error("WAITING_LIST_CHANNEL_ID not set in .env");
      return;
    }

    const waitingChannel = guild.channels.cache.get(channelId);
    if (!waitingChannel || !this.isPermissionableChannel(waitingChannel)) {
      console.error("Waiting list channel not found or not permissionable");
      return;
    }

    try {
      await waitingChannel.permissionOverwrites.create(guild.id, {
        ViewChannel: true,
        SendMessages: false,
      });

      console.log("✅ Setup waiting list base permissions");
    } catch (error) {
      console.error("Error setting up waiting list permissions:", error);
    }
  }

  /**
   * Give waiting role access to waiting-list channel
   */
  static async giveWaitingListAccess(
    guild: Guild,
    roleId: string
  ): Promise<void> {
    const channelId = process.env.WAITING_LIST_CHANNEL_ID;
    if (!channelId) {
      console.error("WAITING_LIST_CHANNEL_ID not set in .env");
      return;
    }

    const waitingChannel = guild.channels.cache.get(channelId);
    if (!waitingChannel || !this.isPermissionableChannel(waitingChannel)) {
      console.error(
        `Waiting list channel ${channelId} not found or not permissionable`
      );
      return;
    }

    const role = guild.roles.cache.get(roleId);
    if (!role) {
      console.error(`Role ${roleId} not found`);
      return;
    }

    try {
      await waitingChannel.permissionOverwrites.create(role, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AddReactions: true,
        AttachFiles: true,
        EmbedLinks: true,
      });

      console.log(`✅ Given ${role.name} access to waiting-list channel`);
    } catch (error) {
      console.error(`Error giving waiting list access:`, error);
    }
  }

  static async giveModuleAccess(guild: Guild, roleId: string): Promise<void> {
    const moduleChannelId = process.env.MODULE_CHANNEL_ID;
    if (!moduleChannelId) {
      console.error("MODULE_CHANNEL_ID not set in .env");
      return;
    }

    const moduleChannel = guild.channels.cache.get(moduleChannelId);
    if (!moduleChannel || !this.isPermissionableChannel(moduleChannel)) {
      console.error("Module channel not found or not permissionable");
      return;
    }

    await moduleChannel.permissionOverwrites.create(roleId, {
      ViewChannel: true,
      SendMessages: false,
      ReadMessageHistory: true,
    });

    console.log(`✅ Given role ${roleId} access to module channel`);
  }

  /**
   * Add new learning channel to the list (untuk update bot tanpa restart)
   */
  static addLearningChannel(channelName: string): void {
    if (!this.learningChannels.includes(channelName)) {
      this.learningChannels.push(channelName);
      console.log(`✅ Added ${channelName} to learning channels list`);
    }
  }

  /**
   * Get current learning channels
   */
  static getLearningChannels(): string[] {
    return [...this.learningChannels];
  }
}
