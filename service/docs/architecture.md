# Event flow (plain text)

Context: videos live in S3 at `userId/videoId/video`; metadata is in a table; playback used presigned S3 URLs that last 3600 s and cannot be revoked.

1. Upload
   client --bytes--> S3
   API --enqueue upload.received{videoId,userId,key}--> SQS upload queue
   worker: receive (message hidden for the visibility timeout)
     -> done-set has videoId? yes: delete, stop
     -> handle(job); done-set.add(videoId); delete
     -> any failure: do nothing; message reappears with receiveCount+1
     -> receiveCount > N: copy to DLQ, delete from main queue

2. Metadata sync
   S3 ObjectCreated --> Lambda handler(event)
     -> parse key -> (userId, videoId, video|thumbnail; extension optional)
     -> any other name: log, skip
     -> version = S3 sequencer, padded
     -> UPDATE videos SET <field>=key, <field>Version=v
        IF no version yet OR stored version < v
     -> condition failed = stale or duplicate event, ignored

3. Creator alerts
   API --produce key=videoId--> topic video.engagement {id,type,videoId,actorId}
   consumer (group "alerts"): handler -> look up creator -> alerts.addIfAbsent(eventId)
     -> only then commit offset(+1)
     -> crash before commit: same message replayed, addIfAbsent says "already", no second alert

4. Playback
   client asks API for a video
   API: canPlay(user, video)? no -> no URL
        yes -> signed CloudFront URL, custom policy {Resource, DateLessThan now+60s}
   takedown: video.status flips; no new URL is issued; URLs already issued expire within 60 s
