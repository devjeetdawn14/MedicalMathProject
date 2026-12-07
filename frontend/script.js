/*
 * Project: Medical Math
 * Author: Devjeet Dawn
 * Copyright (c) 2026 Devjeet Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Original source code. All rights reserved.
 * Third-party libraries retain their respective licenses.
 */
const connectButton = document.getElementById("connectButton");
const connectionStatus = document.getElementById("connectionStatus");

connectButton.addEventListener("click", async () => {

    connectionStatus.textContent = "Connecting...";

    try {
        const response = await fetch("http://localhost:5000");

        if (!response.ok) {
            throw new Error("Backend request failed");
        }

        const data = await response.json();

        connectionStatus.textContent = data.message;
        connectionStatus.style.color = "#4ade80";

    } catch (error) {

        connectionStatus.textContent = "Backend connection failed";
        connectionStatus.style.color = "#f87171";

        console.error(error);
    }
});
