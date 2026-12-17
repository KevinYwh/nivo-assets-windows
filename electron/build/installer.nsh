!macro customInstall
  WriteRegStr HKCU "Software\Google\Chrome\NativeMessagingHosts\com.nivo.assets" "" "$INSTDIR\resources\native-messaging\com.nivo.assets.json"
  WriteRegStr HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.nivo.assets" "" "$INSTDIR\resources\native-messaging\com.nivo.assets.json"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.nivo.assets"
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.nivo.assets"
!macroend
