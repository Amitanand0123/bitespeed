import "dotenv/config";
import express from "express";
import { identify } from "./services/contact.service";

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ message: "Bitespeed Identity Reconciliation Service" });
});

app.post("/identify", async (req, res) => {
  try {
    const { email, phoneNumber } = req.body;

    if (!email && !phoneNumber) {
      res.status(400).json({ error: "At least one of email or phoneNumber must be provided" });
      return;
    }

    // Normalize phoneNumber to string
    const normalizedPhone = phoneNumber != null ? String(phoneNumber) : null;

    const result = await identify({
      email: email || null,
      phoneNumber: normalizedPhone,
    });

    res.status(200).json(result);
  } catch (error) {
    console.error("Error in /identify:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
