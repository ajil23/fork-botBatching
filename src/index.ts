import "dotenv/config";
import { BimbelBot } from "./bot";

/**
 * Titik masuk utama aplikasi.
 * Fungsi ini menginisialisasi dan menjalankan bot.
 */
function main() {
  const bot = new BimbelBot();

  bot.start().catch((error) => {
    console.error("❌ Fatal error during bot startup:", error);
    process.exit(1);
  });

  // Menangani graceful shutdown
  process.on("SIGINT", () => bot.shutdown());
  process.on("SIGTERM", () => bot.shutdown());
}

main();
