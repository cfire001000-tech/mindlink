import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
    },
  });

  const PORT = 3000;

  // In-memory matching queue
  // Map of interest -> socket IDs
  const matchingQueue: Map<string, string[]> = new Map();
  // Map of socket ID -> user data
  const users: Map<string, { uid: string; name: string; interest: string | null; roomId: string | null }> = new Map();

  io.on("connection", (socket) => {
    console.log("User connected:", socket.id);

    socket.on("join_server", (userData: { uid: string; name: string }) => {
      users.set(socket.id, { 
        uid: userData.uid, 
        name: userData.name, 
        interest: null, 
        roomId: null 
      });
      console.log(`User ${userData.name} (${userData.uid}) joined server`);
    });

    socket.on("find_match", (interest: string) => {
      const user = users.get(socket.id);
      if (!user) return;

      user.interest = interest.toLowerCase().trim();
      console.log(`User ${user.name} looking for: ${user.interest}`);

      // Add to queue
      if (!matchingQueue.has(user.interest)) {
        matchingQueue.set(user.interest, []);
      }
      
      const queue = matchingQueue.get(user.interest)!;
      if (!queue.includes(socket.id)) {
        queue.push(socket.id);
      }

      // Try to match
      if (queue.length >= 2) {
        const user1Id = queue.shift()!;
        const user2Id = queue.shift()!;
        
        const roomId = `room_${user.interest}_${Date.now()}`;
        
        const user1 = users.get(user1Id);
        const user2 = users.get(user2Id);
        
        if (user1) user1.roomId = roomId;
        if (user2) user2.roomId = roomId;

        const mockPartner1 = {
          uid: user2Id,
          name: user2?.name || 'Partner',
          skills: [user.interest.charAt(0).toUpperCase() + user.interest.slice(1)],
          interests: ['General Knowledge'],
          bio: `Hi! I am an expert in ${user.interest} and I'd love to share my knowledge with you.`,
          avatar: `https://picsum.photos/seed/${user2Id}/200`,
          isGuest: false,
          nativeLang: 'English'
        };

        const mockPartner2 = {
          uid: user1Id,
          name: user1?.name || 'Partner',
          skills: ['Teaching'],
          interests: [user.interest.charAt(0).toUpperCase() + user.interest.slice(1)],
          bio: `Hello! I'm looking to learn more about ${user.interest}. Let's chat!`,
          avatar: `https://picsum.photos/seed/${user1Id}/200`,
          isGuest: false,
          nativeLang: 'English'
        };

        io.to(user1Id).emit("match_found", { roomId, topic: user.interest, partner: user2?.name, partnerData: mockPartner1 });
        io.to(user2Id).emit("match_found", { roomId, topic: user.interest, partner: user1?.name, partnerData: mockPartner2 });
        
        // Join rooms
        const s1 = io.sockets.sockets.get(user1Id);
        const s2 = io.sockets.sockets.get(user2Id);
        s1?.join(roomId);
        s2?.join(roomId);

        console.log(`Matched ${user1Id} and ${user2Id} in ${roomId}`);
      }
    });

    socket.on("join_direct_chat", (data: { targetUid: string; roomId: string }) => {
      const user = users.get(socket.id);
      if (!user) return;
      
      user.roomId = data.roomId;
      socket.join(data.roomId);
      console.log(`User ${user.name} joined direct chat ${data.roomId}`);
      
      // Find target user's socket and invite them if they are online
      for (const [targetSocketId, targetUser] of users.entries()) {
        if (targetUser.uid === data.targetUid) {
          targetUser.roomId = data.roomId;
          const targetSocket = io.sockets.sockets.get(targetSocketId);
          if (targetSocket) {
            targetSocket.join(data.roomId);
            targetSocket.emit("direct_chat_invite", { 
              roomId: data.roomId, 
              partner: user.name,
              partnerUid: user.uid
            });
            console.log(`Invited ${targetUser.name} to direct chat ${data.roomId}`);
          }
          break;
        }
      }
    });

    socket.on("send_message", (data: { roomId: string; message: string }) => {
      const user = users.get(socket.id);
      if (!user || user.roomId !== data.roomId) return;

      io.to(data.roomId).emit("new_message", {
        id: Math.random().toString(36).substr(2, 9),
        senderId: user.uid,
        senderName: user.name,
        text: data.message,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
    });

    socket.on("leave_room", (roomId: string) => {
      socket.leave(roomId);
      const user = users.get(socket.id);
      if (user) {
        user.roomId = null;
        user.interest = null;
      }
      console.log(`User ${socket.id} left room ${roomId}`);
    });

    socket.on("disconnect", () => {
      const user = users.get(socket.id);
      if (user && user.interest) {
        const queue = matchingQueue.get(user.interest);
        if (queue) {
          matchingQueue.set(user.interest, queue.filter(id => id !== socket.id));
        }
      }
      users.delete(socket.id);
      console.log("User disconnected:", socket.id);
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
