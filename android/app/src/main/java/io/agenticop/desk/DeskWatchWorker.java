package io.agenticop.desk;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

// Checks the desks' status branches (status/<computer> in <login>/desk-sync, one status.json each, see mobile/github.ts
// loadStatuses) about every 15 minutes while the app is closed, with ETags so an unchanged desk costs a 304. Posts a notification
// when an agent is "waiting" for the user or "finished". Android's WebView has no Notification API, so this is the only alert path.
public class DeskWatchWorker extends Worker {
    static final String PREFS = "deskwatch";
    private static final String API = "https://api.github.com";
    private static final String CHANNEL = "desk";
    private static final String SAFE_REPO = "^[\\w.-]+/[\\w.-]+$";
    private static final String SAFE_LOGIN = "^[\\w.-]+$";

    public DeskWatchWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        SharedPreferences prefs = getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        // A plain token from a build before Vault does not open; the next app start re-seals it through setup.
        String token = Vault.open(prefs.getString("token", ""));
        String login = prefs.getString("login", "");
        if (token.isEmpty() || !login.matches(SAFE_LOGIN)) return Result.success();
        // The open app shows its own cards; what it shows counts as alerted, so closing it doesn't replay them.
        boolean visible = MainActivity.visible;
        String stars = prefs.getString("stars", "");
        Set<String> starSet = new HashSet<>();
        for (String r : stars.split(" ")) if (r.matches(SAFE_REPO)) starSet.add(r);
        // New stars change what passes the filter, so cached answers can't be trusted to mean "nothing new".
        boolean useTags = stars.equals(prefs.getString("starsUsed", stars));
        SharedPreferences.Editor edit = prefs.edit();
        String repo = login + "/desk-sync";
        try {
            Http refs = get(token, "/repos/" + repo + "/git/matching-refs/heads/status/", false, useTags ? prefs.getString("etag:refs", "") : "");
            if (refs.code == 401) {
                edit.remove("token").apply(); // signed out on github.com; stop until the app signs in again
                return Result.success();
            }
            String refsBody;
            if (refs.code == 304) refsBody = prefs.getString("refs", "[]");
            else if (refs.code == 200) {
                refsBody = refs.body;
                edit.putString("refs", refs.body).putString("etag:refs", refs.etag);
            } else return Result.success(); // no desk-sync repo yet
            JSONArray list = new JSONArray(refsBody);
            for (int i = 0; i < list.length(); i++) {
                String branch = list.getJSONObject(i).getString("ref").substring("refs/heads/".length());
                if (!branch.matches("^status/[\\w.-]+$")) continue;
                Http f = get(token, "/repos/" + repo + "/contents/status.json?ref=" + branch, true, useTags ? prefs.getString("etag:" + branch, "") : "");
                if (f.code != 200) continue; // 304: nothing changed on this desk
                JSONArray agents = new JSONObject(f.body).getJSONArray("agents");
                boolean first = !prefs.contains("alerted:" + branch);
                Set<String> done = prefs.getStringSet("alerted:" + branch, new HashSet<>());
                Set<String> now = new HashSet<>();
                for (int k = 0; k < agents.length(); k++) {
                    JSONObject a = agents.getJSONObject(k);
                    String state = a.optString("state");
                    if (!state.equals("waiting") && !state.equals("finished")) continue;
                    if (!starSet.isEmpty() && !starSet.contains(a.optString("repo"))) continue;
                    String chat = a.optString("chatId");
                    // A chat that runs again gets a new startedAt, so its next alert is a new key.
                    String key = chat + "|" + state + "|" + a.optString("startedAt");
                    now.add(key);
                    if (visible || first || done.contains(key)) continue;
                    String title = a.optString("title").isEmpty() ? "Untitled chat" : a.optString("title");
                    if (state.equals("waiting")) notify(("w" + chat).hashCode(), "Needs your answer", title);
                    else notify(chat.hashCode(), "Chat finished", title);
                }
                // Only what is still waiting or finished is remembered, so a later wait on the same chat alerts again.
                edit.putStringSet("alerted:" + branch, now).putString("etag:" + branch, f.etag);
            }
            edit.putString("starsUsed", stars).apply();
            return Result.success();
        } catch (Exception e) {
            edit.apply(); // keep the desks that were read, so their alerts don't repeat
            return Result.retry();
        }
    }

    private void notify(int id, String title, String body) {
        Context ctx = getApplicationContext();
        NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= 26) {
            ctx.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Desk alerts", NotificationManager.IMPORTANCE_DEFAULT));
        }
        PendingIntent open = PendingIntent.getActivity(ctx, 0, new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        try {
            nm.notify(id, new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(title)
                .setContentText(body)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build());
        } catch (SecurityException denied) { /* the user turned notifications off */ }
    }

    private static class Http { int code; String body = ""; String etag = ""; }

    private static Http get(String token, String path, boolean raw, String etag) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(API + path).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("Accept", raw ? "application/vnd.github.raw+json" : "application/vnd.github+json");
        if (!etag.isEmpty()) c.setRequestProperty("If-None-Match", etag);
        Http r = new Http();
        r.code = c.getResponseCode();
        if (r.code == 200) {
            String tag = c.getHeaderField("ETag");
            r.etag = tag == null ? "" : tag;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                r.body = out.toString(StandardCharsets.UTF_8.name());
            }
        }
        c.disconnect();
        return r;
    }
}
