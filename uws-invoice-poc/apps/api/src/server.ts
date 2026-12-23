import { app } from "./app";
import { config } from "./config";
import { migrate } from "./db";

await migrate();
app.listen(config.port, () => console.log(`API on http://localhost:${config.port}`));
