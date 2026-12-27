import { io } from "socket.io-client";

// Auto-connect is off — the Room page calls connect() when it needs the socket.
const socket = io({ autoConnect: false });

export default socket;
