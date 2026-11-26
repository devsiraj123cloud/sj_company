import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Stub router — will be replaced by real route modules
app.use('/api', (_req, res) => {
  res.json({ message: 'Dstravels API — routes coming soon' });
});

// Start server
app.listen(PORT, () => {
  console.log(`[server] Dstravels backend running on port ${PORT}`);
});

export default app;
