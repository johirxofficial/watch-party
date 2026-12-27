import { io } from "socket.io-client";

// অটো-কানেক্ট বন্ধ — Room পেজে দরকার হলেই connect() করা হয়।
const socket = io({ autoConnect: false });

export default socket;
