import { LiquidGlassSurface } from '@/components/liquid-glass-surface'
import { NUTRITION_FEATURES_ENABLED } from '@/constants/feature-flags'
import { NATIVE_SHEET_LAYOUT } from '@/constants/native-sheet-layout'
import { useTheme } from '@/contexts/theme-context'
import { useThemedColors } from '@/hooks/useThemedColors'
import { setPendingChatAttachment } from '@/lib/chat-attachment-handoff'
import { haptic } from '@/lib/haptics'
import { Ionicons } from '@expo/vector-icons'
import { Image as ExpoImage } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import * as MediaLibrary from 'expo-media-library'
import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

interface RecentPhoto {
  id: string
  uri: string
}

const MAX_SELECTABLE = 3

export default function ChatAttachmentScreen() {
  const router = useRouter()
  const colors = useThemedColors()
  const { isDark } = useTheme()
  const insets = useSafeAreaInsets()
  const [recentPhotos, setRecentPhotos] = useState<RecentPhoto[]>([])
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([])
  const hasFetchedRef = useRef(false)

  useEffect(() => {
    const fetchPhotos = async () => {
      if (hasFetchedRef.current) return
      const { status } = await MediaLibrary.requestPermissionsAsync()
      if (status !== 'granted') return
      hasFetchedRef.current = true
      const assets = await MediaLibrary.getAssetsAsync({
        first: 24,
        mediaType: 'photo',
        sortBy: [MediaLibrary.SortBy.creationTime],
      })
      setRecentPhotos(assets.assets.map((a) => ({ id: a.id, uri: a.uri })))
    }
    fetchPhotos()
  }, [])

  const dispatch = async (
    action: Parameters<typeof setPendingChatAttachment>[0],
  ) => {
    haptic('light')
    await setPendingChatAttachment(action)
    router.back()
  }

  const launchCamera = async () => {
    try {
      const currentStatus = await ImagePicker.getCameraPermissionsAsync()

      if (currentStatus.status === 'denied' && !currentStatus.canAskAgain) {
        Alert.alert(
          'Camera Access Needed',
          Platform.select({
            ios:
              'To take photos, please enable camera access in Settings > Gym Bot > Camera.',
            android:
              'To take photos, please enable camera access in Settings > Apps > Gym Bot > Permissions.',
          }),
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Open Settings',
              onPress: () => Linking.openSettings(),
            },
          ],
        )
        return
      }

      const permission = await ImagePicker.requestCameraPermissionsAsync()

      if (permission.status !== 'granted') {
        Alert.alert(
          'Camera Permission Required',
          'Gym Bot needs camera access to take photos. You can enable this in your device settings.',
          [
            { text: 'Not Now', style: 'cancel' },
            {
              text: 'Open Settings',
              onPress: () => Linking.openSettings(),
            },
          ],
        )
        return
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: 'images' as any,
        allowsEditing: false,
        quality: 0.8,
      })

      if (!result.canceled && result.assets[0]) {
        await dispatch({
          action: 'photo_selected',
          uri: result.assets[0].uri,
        })
      }
    } catch (error) {
      console.error('Error launching camera from attachment sheet:', error)
      Alert.alert(
        'Camera Error',
        'Failed to open camera. Please check your camera permissions in device settings.',
      )
    }
  }

  const launchLibrary = async () => {
    try {
      const currentStatus = await ImagePicker.getMediaLibraryPermissionsAsync()

      if (currentStatus.status === 'denied' && !currentStatus.canAskAgain) {
        Alert.alert(
          'Photo Library Access Needed',
          Platform.select({
            ios:
              'To select photos, please enable photo library access in Settings > Gym Bot > Photos.',
            android:
              'To select photos, please enable storage access in Settings > Apps > Gym Bot > Permissions.',
          }),
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Open Settings',
              onPress: () => Linking.openSettings(),
            },
          ],
        )
        return
      }

      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()

      if (permission.status !== 'granted') {
        Alert.alert(
          'Photo Library Permission Required',
          'Gym Bot needs photo library access to select photos. You can enable this in your device settings.',
          [
            { text: 'Not Now', style: 'cancel' },
            {
              text: 'Open Settings',
              onPress: () => Linking.openSettings(),
            },
          ],
        )
        return
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images' as any,
        allowsEditing: false,
        quality: 0.8,
        allowsMultipleSelection: true,
        selectionLimit: MAX_SELECTABLE,
      })

      if (!result.canceled && result.assets.length > 0) {
        const uris = result.assets.map((asset) => asset.uri)
        await dispatch(
          uris.length === 1
            ? { action: 'photo_selected', uri: uris[0] }
            : { action: 'photos_selected', uris },
        )
      }
    } catch (error) {
      console.error('Error launching library from attachment sheet:', error)
      Alert.alert(
        'Photo Library Error',
        'Failed to open photo library. Please check your photo library permissions in device settings.',
      )
    }
  }

  const togglePhoto = (photoId: string) => {
    haptic('light')
    setSelectedPhotoIds((prev) => {
      if (prev.includes(photoId)) return prev.filter((id) => id !== photoId)
      if (prev.length >= MAX_SELECTABLE) return prev
      return [...prev, photoId]
    })
  }

  const confirmSelection = async () => {
    if (selectedPhotoIds.length === 0) return

    try {
      const resolvedUris = await Promise.all(
        selectedPhotoIds.map(async (photoId) => {
          const info = await MediaLibrary.getAssetInfoAsync(photoId)
          return info.localUri || info.uri
        }),
      )

      const readableUris = resolvedUris.filter(
        (uri): uri is string => typeof uri === 'string' && uri.length > 0,
      )

      if (readableUris.length === 0) {
        Alert.alert(
          'Photo Error',
          'Could not access the selected photo files. Please try again.',
        )
        return
      }

      await dispatch(
        readableUris.length === 1
          ? { action: 'photo_selected', uri: readableUris[0] }
          : { action: 'photos_selected', uris: readableUris },
      )
    } catch (error) {
      console.error('Error resolving selected photos:', error)
      Alert.alert(
        'Photo Error',
        'Could not prepare the selected photos. Please try again.',
      )
    }
  }

  const PHOTO_SIZE = 88
  const PHOTO_GAP = 3
  const CORNER_RADIUS = 10

  const actions = [
    {
      id: 'generate-workout',
      icon: 'flash-outline' as const,
      label: 'Create Workout',
      subtitle: 'Create a custom workout plan',
      onPress: () => dispatch({ action: 'generate_workout' }),
    },
    ...(NUTRITION_FEATURES_ENABLED
      ? [
          {
            id: 'scan-food',
            icon: 'scan-outline' as const,
            label: 'Scan Food',
            subtitle: 'Identify food with camera',
            onPress: () => dispatch({ action: 'scan_food' }),
          },
        ]
      : []),
  ]

  const content = (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingHorizontal: NATIVE_SHEET_LAYOUT.horizontalPadding,
        paddingTop: NATIVE_SHEET_LAYOUT.topPadding,
        paddingBottom:
          insets.bottom + NATIVE_SHEET_LAYOUT.bottomSafeAreaPadding,
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* Title + All Photos / Send button */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <TouchableOpacity
          onPress={() => {
            void launchLibrary()
          }}
          hitSlop={8}
        >
          <Text
            style={{
              fontSize: 15,
              fontWeight: '500',
              color: colors.brandPrimary,
            }}
          >
            All Photos
          </Text>
        </TouchableOpacity>

        {selectedPhotoIds.length > 0 && (
          <TouchableOpacity onPress={confirmSelection} hitSlop={8}>
            <Text
              style={{
                fontSize: 15,
                fontWeight: '600',
                color: colors.brandPrimary,
              }}
            >
              Add {selectedPhotoIds.length} Photo
              {selectedPhotoIds.length > 1 ? 's' : ''}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Photo strip */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: PHOTO_GAP, paddingBottom: 2 }}
        style={{ flexShrink: 0, marginBottom: 24 }}
      >
        {/* Camera tile */}
        <TouchableOpacity
          onPress={() => {
            void launchCamera()
          }}
          style={{
            width: PHOTO_SIZE,
            height: PHOTO_SIZE,
            borderRadius: CORNER_RADIUS,
            backgroundColor: colors.surfaceSubtle,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="camera" size={28} color={colors.textSecondary} />
        </TouchableOpacity>

        {/* Recent photos */}
        {recentPhotos.map((photo) => {
          const isSelected = selectedPhotoIds.includes(photo.id)
          const selectionIndex = selectedPhotoIds.indexOf(photo.id)
          const atLimit =
            selectedPhotoIds.length >= MAX_SELECTABLE && !isSelected

          return (
            <TouchableOpacity
              key={photo.id}
              onPress={() => togglePhoto(photo.id)}
              disabled={atLimit}
              style={{
                width: PHOTO_SIZE,
                height: PHOTO_SIZE,
                borderRadius: CORNER_RADIUS,
                overflow: 'hidden',
                opacity: atLimit ? 0.4 : 1,
              }}
            >
              <ExpoImage
                source={{ uri: photo.uri }}
                style={{ width: PHOTO_SIZE, height: PHOTO_SIZE }}
                contentFit="cover"
              />
              {isSelected && (
                <View
                  style={{
                    ...StyleSheet.absoluteFillObject,
                    backgroundColor: 'rgba(0,0,0,0.25)',
                  }}
                />
              )}
              {/* Selection badge */}
              <View
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 5,
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  backgroundColor: isSelected
                    ? colors.brandPrimary
                    : 'rgba(0,0,0,0.35)',
                  borderWidth: isSelected ? 0 : 1.5,
                  borderColor: 'rgba(255,255,255,0.8)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {isSelected && (
                  <Text
                    style={{
                      color: '#fff',
                      fontSize: 11,
                      fontWeight: '700',
                      lineHeight: 13,
                    }}
                  >
                    {selectionIndex + 1}
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          )
        })}
      </ScrollView>

      {/* Action rows */}
      {actions.map((action) => (
        <TouchableOpacity
          key={action.id}
          onPress={action.onPress}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 16,
          }}
        >
          <Ionicons
            name={action.icon}
            size={22}
            color={colors.textPrimary}
            style={{ marginRight: 14 }}
          />
          <View style={{ flex: 1 }}>
            <Text
              style={{
                fontSize: 16,
                fontWeight: '500',
                color: colors.textPrimary,
                lineHeight: 21,
              }}
            >
              {action.label}
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: colors.textTertiary,
                lineHeight: 18,
              }}
            >
              {action.subtitle}
            </Text>
          </View>
        </TouchableOpacity>
      ))}
    </ScrollView>
  )

  return (
    <View
      collapsable={false}
      style={{ flex: 1, backgroundColor: 'transparent' }}
    >
      <LiquidGlassSurface
        style={StyleSheet.absoluteFill}
        fallbackStyle={{
          backgroundColor: isDark
            ? 'rgba(28,28,30,0.82)'
            : 'rgba(242,242,247,0.82)',
        }}
      />
      {content}
    </View>
  )
}
