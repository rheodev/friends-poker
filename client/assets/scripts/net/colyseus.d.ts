/** Provided by the plugin script lib/colyseus.js. */
declare const Colyseus: {
  Client: new (endpoint: string) => {
    auth: { token: string };
    joinById(roomId: string): Promise<any>;
  };
};
