import app from './app';
import { runAllCronTasks } from './services/notificationCronService';

const PORT = process.env.PORT || 4000;
const CRON_INTERVAL_MS = 60 * 1000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Swagger docs available at http://localhost:${PORT}/api-docs`);

  // Background worker for scheduled notifications and local-time business events.
  // Uses a self-rescheduling loop (rather than overlapping setInterval) so a slow
  // cycle can never overlap with the next 60-second tick.
  if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_NOTIFICATION_CRON !== 'true') {
    const scheduleNextCronCycle = () => {
      const timer = setTimeout(async () => {
        try {
          await runAllCronTasks();
        } catch (err) {
          console.warn('[cronRunner] Background notification cycle error:', err);
        } finally {
          scheduleNextCronCycle();
        }
      }, CRON_INTERVAL_MS);

      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    };

    scheduleNextCronCycle();
  }
});
